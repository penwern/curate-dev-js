import { test } from "node:test";
import assert from "node:assert/strict";

test("the worker that serves the viewer page is active before the viewer is added", async (t) => {
  const stubs = {
    window: {
      replayWebPageLoaded: true,
      location: { origin: "https://curate.example" },
      addEventListener() {},
    },
    document: {
      addEventListener() {},
      createElement: (tag) => ({
        tag,
        style: {},
        children: [],
        setAttribute() {},
        appendChild(child) {
          this.children.push(child);
        },
      }),
    },
    navigator: {
      serviceWorker: {
        getRegistration: async () => undefined,
        register: async (url, { scope }) => {
          registered = { url, scope, viewerAdded: container.children.length > 0 };
          return { active: { state: "activated" } };
        },
      },
    },
  };
  for (const [name, value] of Object.entries(stubs)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() =>
      original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name],
    );
  }

  let registered;
  const container = document.createElement("div");
  const { Curate } = await import("../../core/CurateFunctions/CurateFunctions.js");
  const { registerWarcViewerRoute } = await import("./warc-viewer.js");
  let open;
  t.mock.method(Curate.router, "addRoute", (path, handler) => {
    open = handler;
  });
  registerWarcViewerRoute();
  await open(container, { params: { fileUrl: "https://curate.example/a.wacz" } });

  const url = new URL(registered.url, window.location.origin);
  assert.equal(url.pathname, "/workers/sw.js");
  assert.equal(url.searchParams.get("serveIndex"), "1");
  assert.equal(registered.scope, "/workers/");
  assert.equal(registered.viewerAdded, false);
  assert.equal(container.children[0].children[0].tag, "replay-web-page");
});
