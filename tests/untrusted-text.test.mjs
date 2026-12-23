import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { beforeEach, test } from "node:test";
import DOMPurify from "dompurify";

// File names, metadata, catalogue records and emails are written by other people. These tests
// hold the places where that text meets the page.
const HOSTILE = '<img src=x onerror="alert(1)">';
const src = new URL("../src/js/", import.meta.url);

globalThis.window = { location: { origin: "https://curate.test" }, addEventListener() {} };
// DOMPurify needs a browser, so this stands in for it: its output is recognisable, and it
// records what it was asked to clean and under which rules.
const cleaned = [];
DOMPurify.sanitize = (html, config) => {
  cleaned.push({ html, config });
  return `cleaned(${cleaned.length})`;
};
const { EmailBody } =
  await import("../src/js/web-components/email-renderer/components/email-body.js");
const { getSingleCurateEmail } =
  await import("../src/js/web-components/email-renderer/data/dataService.js");
const { default: CurateUi } = await import("../src/js/core/CurateFunctions/CurateUi.js");

beforeEach(() => {
  cleaned.length = 0;
});

test("popup titles and messages are shown as text, not run as HTML", () => {
  const made = [];
  const element = (tag) => {
    const el = {
      tag,
      style: {},
      children: [],
      classList: { add: (...names) => (el.classes = names) },
      setAttribute() {},
      addEventListener() {},
      appendChild: (child) => el.children.push(child),
    };
    made.push(el);
    return el;
  };
  globalThis.document = {
    createElement: element,
    createTextNode: (text) => ({ text }),
    addEventListener() {},
    getElementById: () => null,
    head: element("head"),
    body: element("body"),
  };
  CurateUi.modals.curatePopup({ title: HOSTILE, message: HOSTILE, type: "error" }).fire();
  const byClass = (name) => made.find((el) => el.classes?.includes(name));
  assert.ok(byClass("config-popup-title").children.some((child) => child.text === HOSTILE));
  assert.equal(byClass("config-popup-message").textContent, HOSTILE);
  assert.ok(made.every((el) => !String(el.innerHTML ?? "").includes("onerror")));
});

function emailBody(props) {
  const target = { innerHTML: "" };
  const body = new EmailBody();
  Object.assign(body, props);
  Object.defineProperty(body, "shadowRoot", { value: { querySelector: () => target } });
  return { target, show: () => body.updated(new Map([["htmlContent", ""]])) };
}

test("only the sanitiser's output reaches the page when an email is shown", async () => {
  const { target, show } = emailBody({ htmlContent: `<p>Dear all</p>${HOSTILE}` });
  await show();
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].html, `<p>Dear all</p>${HOSTILE}`);
  assert.equal(target.innerHTML, "cleaned(1)");
});

test("inline pictures are put in before the email is cleaned, not after", async () => {
  const { target, show } = emailBody({
    htmlContent: '<img src="cid:logo@curate.test">',
    attachments: [
      { inline: true, contentId: "<logo@curate.test>", path: `data:image/png,"${HOSTILE}` },
    ],
  });
  await show();
  assert.equal(cleaned[0].html, `<img src="data:image/png,"${HOSTILE}">`);
  assert.equal(target.innerHTML, "cleaned(1)");
});

test("the rules for emails allow no scripts, frames, forms or event handlers", async () => {
  await emailBody({ htmlContent: "<p>x</p>" }).show();
  const { ALLOWED_TAGS, ALLOWED_ATTR, ALLOWED_URI_REGEXP, ...others } = cleaned[0].config;
  const active =
    /^(script|iframe|frame|object|embed|form|input|button|svg|math|link|meta|base|style|template)$/i;
  assert.deepEqual(
    ALLOWED_TAGS.filter((tag) => active.test(tag)),
    [],
  );
  assert.deepEqual(
    ALLOWED_ATTR.filter((name) => /^(on|srcdoc$|formaction$|srcset$|action$)/i.test(name)),
    [],
  );
  assert.deepEqual(others, {}, "a new option can widen the rules, so check it here first");
  for (const uri of ["javascript:alert(1)", "JavaScript:alert(1)", "vbscript:x", "file:///etc"]) {
    assert.doesNotMatch(uri, ALLOWED_URI_REGEXP);
  }
  for (const uri of ["https://curate.test/", "mailto:a@curate.test", "blob:x", "#top"]) {
    assert.match(uri, ALLOWED_URI_REGEXP);
  }
});

test("an email file is cleaned as it is read, and its plain fields stay plain", async () => {
  const eml = [
    `Subject: Minutes ${HOSTILE}`,
    "From: Clerk <clerk@curate.test>",
    "Content-Type: text/html; charset=utf-8",
    "",
    `<p>Attached</p>${HOSTILE}`,
  ].join("\r\n");
  window.pydio = {
    _dataModel: { loadPathInfoSync: (path, done) => done({ path }) },
    ApiClient: { getPlainContent: (_node, done) => done(eml) },
  };
  const { email, body } = await getSingleCurateEmail("/minutes.eml");
  assert.equal(cleaned.length, 1);
  assert.match(cleaned[0].html, /onerror/);
  assert.equal(body.html, "cleaned(1)");
  assert.equal(email.subject, `Minutes ${HOSTILE}`);
});

// Lit and React escape every value put into a template, which is what keeps these screens safe.
// The calls below step around that, so none of them belongs here. email-body.js is the one place
// that has to, and the tests above cover it.
test("screens that show outside content leave the escaping to Lit and React", () => {
  const screens = [
    "info-panel-cards",
    "web-components/archivesspace-browser",
    "web-components/atom-search",
    "web-components/calm-integration-ui",
    "web-components/dashboard",
    "web-components/email-renderer/components",
    "web-components/preservation-go-configs-menu",
    "web-components/pure-integration-ui",
  ];
  const raw =
    /\b(innerHTML|outerHTML|insertAdjacentHTML|unsafeHTML|unsafeStatic|dangerouslySetInnerHTML|createContextualFragment|document\.write)\b/;
  let read = 0;
  for (const screen of screens) {
    const dir = new URL(`${screen}/`, src);
    for (const file of readdirSync(dir, { recursive: true })) {
      if (!/\.jsx?$/.test(file) || file.endsWith(".test.js") || file === "email-body.js") continue;
      read++;
      assert.doesNotMatch(readFileSync(new URL(file, dir), "utf8"), raw, `${screen}/${file}`);
    }
  }
  assert.ok(read > 50, `only ${read} files were read`);
});
