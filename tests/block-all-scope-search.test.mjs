import assert from "node:assert/strict";
import { test } from "node:test";
import { isAllScopeSearch } from "../src/js/core/BlockAllScopeSearch.js";

const body = (Query) => JSON.stringify({ Query, Size: 10 });

test("all-scope searches are blocked", () => {
  assert.equal(isAllScopeSearch(body({ FileName: "*" })), true);
  assert.equal(isAllScopeSearch(body({ FileName: "x", PathPrefix: [] })), true);
});

test("scoped searches are allowed", () => {
  assert.equal(isAllScopeSearch(body({ PathPrefix: ["personal-files"] })), false);
  assert.equal(isAllScopeSearch(body({ UUIDs: ["abc"] })), false);
  assert.equal(isAllScopeSearch(body({ Paths: ["/a"] })), false);
});

test("non-JSON or query-less bodies are allowed", () => {
  assert.equal(isAllScopeSearch("not json"), false);
  assert.equal(isAllScopeSearch(undefined), false);
  assert.equal(isAllScopeSearch("{}"), false);
});

// Loads a fresh copy of the module, as a host with this setting would. The module patches the page
// once as it loads, so each copy needs its own address.
let copies = 0;
async function hostWith(setting) {
  const sent = [];
  class XMLHttpRequest extends EventTarget {
    open(method, url, ...rest) {
      this.opened = [method, url, ...rest];
    }
    send(body) {
      sent.push([...this.opened, body]);
    }
  }
  const notices = [];
  Object.assign(globalThis, {
    XMLHttpRequest,
    window: { curateBlockAllScopeSearch: setting },
    pydio: { displayMessage: (type) => notices.push(type) },
  });
  await import(`../src/js/core/BlockAllScopeSearch.js?copy=${++copies}`);
  const request = (method, url, body) => {
    const xhr = new XMLHttpRequest();
    const finished = new Promise((resolve) => xhr.addEventListener("loadend", () => resolve(xhr)));
    xhr.open(method, url, true);
    xhr.send(body);
    return finished;
  };
  return { sent, notices, request };
}
const SEARCH = "https://curate.test/a/search/nodes";
const everywhere = body({ FileName: "*" });

test("a blocked search never leaves the browser, and Cells gets an empty answer", async () => {
  const { sent, notices, request } = await hostWith(true);
  const xhr = await request("post", `${SEARCH}?x=1`, everywhere);
  assert.deepEqual(sent, []);
  assert.deepEqual([xhr.readyState, xhr.status, xhr.responseText], [4, 200, "{}"]);
  assert.equal(xhr.getResponseHeader("Content-Type"), "application/json");
  await request("POST", SEARCH, everywhere);
  assert.deepEqual(notices, ["ERROR"], "the notice is not repeated for every key press");
});

test("every other request is sent on unchanged", async () => {
  const { sent, request } = await hostWith(true);
  const requests = [
    ["POST", SEARCH, body({ PathPrefix: ["personal-files"] })],
    ["POST", "https://curate.test/a/tree/stats", everywhere],
    ["GET", SEARCH, undefined],
  ];
  requests.forEach((r) => request(...r));
  assert.deepEqual(
    sent,
    requests.map(([method, url, sentBody]) => [method, url, true, sentBody]),
  );
});

test("a host without the setting is left alone", async () => {
  const { sent, request } = await hostWith(false);
  request("POST", SEARCH, everywhere);
  assert.equal(sent.length, 1);
});
