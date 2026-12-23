import assert from "node:assert/strict";
import { test } from "node:test";
import DOMPurify from "dompurify";

globalThis.window = { location: { origin: "https://curate.test" } };
// DOMPurify needs a browser. This stand-in runs the picture rule over the attributes of the
// email, the way DOMPurify does, and returns what is left of them.
let rules = [];
DOMPurify.addHook = (point, rule) => rules.push([point, rule]);
DOMPurify.removeHook = (point, rule) =>
  (rules = rules.filter(([p, r]) => p !== point || r !== rule));
DOMPurify.sanitize = (html) =>
  html.replace(/ (src|href|style|alt)="([^"]*)"/g, (_all, attrName, attrValue) => {
    const data = { attrName, attrValue, keepAttr: true };
    for (const [point, rule] of rules) {
      assert.equal(point, "uponSanitizeAttribute");
      rule({}, data);
    }
    return data.keepAttr ? ` ${attrName}="${data.attrValue}"` : "";
  });
const { EmailBody } =
  await import("../src/js/web-components/email-renderer/components/email-body.js");

async function show(htmlContent, props = {}) {
  const target = { innerHTML: "" };
  const body = new EmailBody();
  Object.assign(body, { htmlContent, ...props });
  Object.defineProperty(body, "shadowRoot", { value: { querySelector: () => target } });
  await body.updated(new Map([["htmlContent", ""], ...Object.keys(props).map((k) => [k, null])]));
  return { body, target };
}

for (const src of [
  "https://pictures.test/logo.png",
  "HTTP://pictures.test/logo.png",
  "//pictures.test/logo.png",
  "/logo.png",
  "ftp://pictures.test/logo.png",
]) {
  test(`a picture kept at ${src} is left out and its description stays`, async () => {
    const { target } = await show(`<img alt="Logo" src="${src}">`);
    assert.equal(target.innerHTML, '<img alt="Logo">');
  });
}

for (const src of ["data:image/png;base64,AAAA", "blob:https://curate.test/1"]) {
  test(`a picture carried in the email as ${src.slice(0, 5)} is shown`, async () => {
    const { target } = await show(`<img src="${src}">`);
    assert.equal(target.innerHTML, `<img src="${src}">`);
  });
}

test("an inline picture is shown from its signed link; other pictures there are not", async () => {
  const link = "https://curate.test/io/ws/mail/logo.png?X-Amz-Signature=abc&X-Amz-Expires=900";
  window.pydio = {
    _dataModel: { loadPathInfoSync: (path, done) => done({ path }) },
    ApiClient: { buildPresignedGetUrl: (_node, done) => done(link) },
  };
  const { setArchiveBasePath } =
    await import("../src/js/web-components/email-renderer/data/dataService.js");
  setArchiveBasePath({ mode: "curate", basePath: "/mail", workspace: "ws" });
  const { target } = await show(
    '<img src="cid:logo@curate.test"><img src="https://curate.test/io/ws/other.png">',
    { attachments: [{ inline: true, contentId: "<logo@curate.test>", path: "logo.png" }] },
  );
  assert.equal(target.innerHTML, `<img src="${link}"><img>`);
});

for (const [style, left] of [
  ["color:red;background:url(https://pictures.test/a.png);padding:4px", "color:red;padding:4px"],
  ["background-image: URL('//pictures.test/a.png')", ""],
  ["background:image-set('https://pictures.test/a.png' 1x);margin:0", "margin:0"],
  ["background:u\\72l(https://pictures.test/a.png);margin:0", "margin:0"],
  ["--a:url(https://pictures.test/a.png);background:var(--a)", "background:var(--a)"],
  ["font-family:Arial, sans-serif;width:50%", "font-family:Arial, sans-serif;width:50%"],
]) {
  test(`the styling "${style}" keeps everything but the picture`, async () => {
    const { target } = await show(`<p style="${style}">Text</p>`);
    assert.equal(target.innerHTML, `<p style="${left}">Text</p>`);
  });
}

test("links to other sites still work", async () => {
  const link = '<a href="https://example.test/">site</a>';
  assert.equal((await show(link)).target.innerHTML, link);
});

test("the message about external pictures is shown, and closing it does not load them", async () => {
  const picture = '<img src="https://pictures.test/logo.png">';
  const { body, target } = await show(picture, { hasExternalImages: true });
  const page = () => JSON.stringify(body.render());
  assert.match(page(), /External images are blocked for your privacy/);
  body.showExternalImages = true; // what the Dismiss button does
  await body.updated(new Map([["showExternalImages", false]]));
  assert.doesNotMatch(page(), /External images are blocked/);
  assert.equal(target.innerHTML, "<img>");
});

test("the picture rule applies to the email only", async () => {
  await show("<p>x</p>");
  assert.deepEqual(rules, []);
});
