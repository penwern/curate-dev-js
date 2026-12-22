import { test } from "node:test";
import assert from "node:assert/strict";
import CurateRouter from "./CurateRouter.js";

test("a function title is read when the page opens, not when the route is added", (t) => {
  const original = {
    window: globalThis.window,
    document: globalThis.document,
    history: globalThis.history,
  };
  t.after(() => Object.assign(globalThis, original));
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });

  const created = [];
  const element = () => {
    const el = { style: {}, appendChild() {}, addEventListener() {}, remove() {} };
    created.push(el);
    return el;
  };
  globalThis.document = {
    createElement: element,
    querySelector: () => null,
    addEventListener() {},
    body: element(),
  };
  globalThis.history = { pushState() {}, replaceState() {} };
  globalThis.window = {
    location: { pathname: "/welcome/", search: "", href: "https://curate.example/welcome/" },
    addEventListener() {},
  };

  let siteName;
  CurateRouter.initialize();
  CurateRouter.addRoute("/named", () => {}, { title: () => `${siteName} Dashboard` });
  CurateRouter.addRoute("/fixed", () => {}, { title: "PDF Viewer" });
  siteName = "Curate";

  CurateRouter.open("/named");
  assert.ok(created.some((el) => el.textContent === "Curate Dashboard"));
  assert.equal(CurateRouter.getCurrentPage().title, "Curate Dashboard");

  CurateRouter.open("/fixed");
  assert.ok(created.some((el) => el.textContent === "PDF Viewer"));
  assert.equal(CurateRouter.getCurrentPage().title, "PDF Viewer");
});
