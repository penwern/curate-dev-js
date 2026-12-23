import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

// The router keeps one page state for the whole browser tab, so the timers are faked once here
// and each test starts from a normal Cells address.
mock.timers.enable({ apis: ["setTimeout", "setInterval"] });

const location = { pathname: "/", search: "" };
const element = () => ({ style: {}, addEventListener() {}, appendChild() {}, remove() {} });
globalThis.window = {
  location,
  addEventListener() {},
  history: {
    pushState: (_state, _title, url) => (location.pathname = url),
    replaceState: (_state, _title, url) => (location.pathname = url),
  },
};
globalThis.history = window.history;
globalThis.document = {
  createElement: element,
  querySelector: () => null,
  addEventListener() {},
  body: element(),
};
globalThis.requestAnimationFrame = (fn) => fn();
globalThis.customElements ??= { whenDefined: async () => {} };

const { default: router } = await import("../src/js/core/CurateFunctions/CurateRouter.js");
const { registerEmailViewerRoute } = await import("../src/js/custom-pages/routes/email-viewer.js");

const opened = [];
router.initialize();
router.addRoute("/open", (_box, { params }) => void opened.push(["open", params]));
router.addRoute("/item/:id", (_box, { params }) => void opened.push(["item", params]));
router.addRoute("/internal", (_box, { params }) => void opened.push(["internal", params]), {
  allowUrlAccess: false,
});
router.addRoute("/broken", () => Promise.reject(new Error("component failed to start")));

function visit(pathname) {
  location.pathname = pathname;
  router.checkRoute();
}

beforeEach((t) => {
  for (const level of ["warn", "error"]) t.mock.method(console, level, () => {});
  globalThis.pydio = { user: { id: "alice" } };
  router.close();
  visit("/ws-quarantine/");
  opened.length = 0;
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a page opens from its address for a signed-in user", () => {
  visit("/custom/item/a%2Fb");
  assert.deepEqual(opened, [["item", { id: "a/b" }]]);
  assert.equal(router.isActive(), true);
  visit("/ws-quarantine/");
  assert.equal(router.isActive(), false);
});

test("a page meant to be opened by the app only cannot be opened from an address", () => {
  visit("/custom/internal");
  assert.deepEqual(opened, []);
  assert.equal(router.isActive(), false);
  assert.equal(location.pathname, "/ws-quarantine/");

  router.open("/internal", { path: "a" });
  assert.deepEqual(opened, [["internal", { path: "a" }]]);
});

test("the email viewer is one of those pages", () => {
  registerEmailViewerRoute();
  visit("/custom/render-email");
  assert.equal(router.isActive(), false);
  assert.equal(location.pathname, "/ws-quarantine/");
});

test("nothing opens before sign-in, and it opens once the user is known", () => {
  pydio.user = null;
  visit("/custom/open");
  mock.timers.tick(500);
  assert.deepEqual(opened, []);
  assert.equal(router.isActive(), false);
  pydio.user = { id: "alice" };
  mock.timers.tick(200);
  assert.deepEqual(opened, [["open", {}]]);
});

test("a page that fails to start shows an error page that can be closed", async () => {
  visit("/custom/broken");
  await settle();
  assert.equal(router.getCurrentPage().title, "Error");
  router.close();
  assert.equal(router.isActive(), false);
  assert.equal(location.pathname, "/ws-quarantine/");
  visit("/custom/open");
  assert.deepEqual(opened, [["open", {}]], "other pages still open");
});
