import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const ORIGIN = "https://curate.test";
globalThis.window = { location: { origin: ORIGIN } };
await import("lit"); // takes its own stand-in for HTMLElement, so load it before setting one
globalThis.HTMLElement ??= class {};
await import("../src/js/web-components/dashboard/dashboard.js");
const { currentUserCanViewDashboard } =
  await import("../src/js/web-components/dashboard/client.js");

let requests;
let refuse;

beforeEach((t) => {
  t.mock.method(console, "error", () => {});
  requests = [];
  refuse = null;
  window.pydio = undefined;
  globalThis.PydioApi = { _PydioRestClient: { getOrUpdateJwt: async () => "session-token" } };
  const storage = new Map();
  globalThis.sessionStorage = {
    get length() {
      return storage.size;
    },
    key: (i) => [...storage.keys()][i] ?? null,
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  };
  globalThis.document = { body: {} };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
  globalThis.requestAnimationFrame = () => {};
  globalThis.fetch = async (url, { method, body }) => {
    requests.push([`${method} ${url}`, body && JSON.parse(body)]);
    if (refuse) return new Response("{}", { status: refuse, statusText: "Refused" });
    return Response.json({});
  };
});

function openDashboard(user) {
  window.pydio = { user };
  const page = new (customElements.get("admin-dashboard"))();
  // There is no browser to draw in: the tests read what render() returns instead.
  page.createRenderRoot = () => ({});
  page.enableUpdating = () => {};
  page.connectedCallback();
  return page;
}

const users = {
  "nobody signed in": [null, false],
  "a standard user": [{ isAdmin: false, idmUser: { Roles: [{ Label: "Archivists" }] } }, false],
  "a user whose roles have not loaded": [{ isAdmin: false }, false],
  "an administrator": [{ isAdmin: true }, true],
  "a member of SuperUser": [
    { isAdmin: false, idmUser: { Roles: [{ Label: "Archivists" }, { Label: "SuperUser" }] } },
    true,
  ],
};

for (const [who, [user, allowed]] of Object.entries(users)) {
  test(`${who} ${allowed ? "can" : "cannot"} open the dashboard`, async () => {
    const page = openDashboard(user);
    assert.equal(Boolean(currentUserCanViewDashboard()), allowed);
    const shown = JSON.stringify(page.render());
    assert.equal(shown.includes("Access restricted"), !allowed);
    assert.equal(shown.includes("panel-container"), allowed);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(requests.length > 0, allowed, "data is asked for only when it may be shown");
  });
}

function deletions(...ticked) {
  const panel = new (customElements.get("deletions-panel"))();
  panel._tableRows = ["ws/recycle_bin/a.txt", "ws/recycle_bin/b.txt", "ws/recycle_bin/c.txt"].map(
    (path) => ({ path, name: path, mtime: 0 }),
  );
  ticked.forEach((name) => panel._toggleRow(`ws/recycle_bin/${name}`, true));
  return panel;
}
const ticked = [{ Path: "ws/recycle_bin/a.txt" }, { Path: "ws/recycle_bin/c.txt" }];
const left = (panel) => panel._tableRows.map((row) => row.path.at(-5));

test("permanent deletion removes the ticked files and only those", async () => {
  const panel = deletions("a.txt", "b.txt", "c.txt");
  panel._toggleRow("ws/recycle_bin/b.txt", false);
  await panel._deleteSelectedPermanently();
  assert.deepEqual(requests, [["POST /a/tree/delete", { Nodes: ticked, RemovePermanently: true }]]);
  assert.deepEqual(left(panel), ["b"]);
  assert.equal(panel._selected.size, 0);
});

test("restoring sends the ticked files to restore, never to delete", async () => {
  const panel = deletions("a.txt", "c.txt");
  await panel._restoreSelected();
  assert.deepEqual(requests, [["POST /a/tree/restore", { Nodes: ticked }]]);
});

test("nothing is sent when nothing is ticked, or while an action is still running", async () => {
  await deletions()._deleteSelectedPermanently();
  await deletions()._restoreSelected();
  assert.deepEqual(requests, []);

  const panel = deletions("a.txt");
  await Promise.all([panel._deleteSelectedPermanently(), panel._deleteSelectedPermanently()]);
  assert.equal(requests.length, 1);
});

test("a refused deletion or restore is shown, and the files stay in the list", async () => {
  refuse = 403;
  for (const [action, message] of [
    ["_deleteSelectedPermanently", /^Permanent deletion failed: API 403/],
    ["_restoreSelected", /^Restore failed: API 403/],
  ]) {
    const panel = deletions("a.txt");
    await panel[action]();
    assert.match(panel._actionError, message);
    assert.equal(panel._tableRows.length, 3);
    assert.equal(panel._selected.size, 1);
  }
});

test("switching workspace clears the ticks, so the next delete cannot reach hidden files", () => {
  const panel = deletions("a.txt");
  panel._confirmDelete = true;
  panel.updated(new Map([["selectedWorkspace", "ws"]]));
  assert.equal(panel._selected.size, 0);
  assert.equal(panel._confirmDelete, false);
});
