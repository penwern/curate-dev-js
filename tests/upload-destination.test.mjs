import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

// Runs the real upload counter, event delegation and permission rule together, in page order.
const listeners = [];
const onWindow = {};
const store = { pushSession() {}, handleDropEventResults: (...args) => uploads.push(args) };
let uploads = [];
let popups = [];
let observers = {};
let waiting = [];

globalThis.window = {
  location: { origin: "https://curate.test", pathname: "/" },
  addEventListener: (name, fn) => (onWindow[name] = fn),
  UploaderModel: { Store: { getInstance: () => store } },
};
globalThis.document = {
  addEventListener: (type, fn) => listeners.push({ type, fn }),
};
globalThis.maxUploadFiles = 1000;
const { default: CurateUi } = await import("../src/js/core/CurateFunctions/CurateUi.js");
CurateUi.modals.curatePopup = function (props) {
  return { fire: () => popups.push(props) };
};
globalThis.Curate = { ui: CurateUi };
await import("../src/js/core/UploadLimits/UploadLimiter.js");
await import("../src/js/core/PermissionEnforcers.js");

const settle = () => new Promise((resolve) => setImmediate(resolve));

function user({ id = "sam", isAdmin = false, roles = ["StandardUser"], slug, unreadable }) {
  const account = {
    id,
    isAdmin,
    getActiveRepositoryObject: () => ({ getSlug: () => slug }),
    getIdmUser: () =>
      new Promise((resolve, reject) =>
        waiting.push(() => {
          if (unreadable) return reject(new Error("no answer"));
          account.idmUser = { Roles: roles.map((Label) => ({ Label })) };
          resolve(account.idmUser);
        }),
      ),
  };
  return account;
}

// Cells makes a new user object each time the registry loads, which includes a workspace switch.
async function open(options, { answered = true } = {}) {
  pydio.user = options && user(options);
  observers.registry_loaded?.();
  if (answered) await answerRoles();
}
async function answerRoles() {
  waiting.splice(0).forEach((answer) => answer());
  await settle();
}

beforeEach(async () => {
  uploads = [];
  popups = [];
  observers = {};
  waiting = [];
  globalThis.pydio = window.pydio = {
    user: null,
    Parameters: new Map(),
    observe: (name, fn) => (observers[name] = fn),
    getContextHolder: () => ({ getContextNode: () => "open folder" }),
  };
  onWindow.load();
});

function drop(types = ["Files"]) {
  const file = { name: "scan.tif" };
  const calls = new Set();
  const event = {
    target: { matches: () => true },
    dataTransfer: { types, files: types.includes("Files") ? [file] : [], items: [] },
    preventDefault: () => calls.add("preventDefault"),
    stopPropagation: () => calls.add("stopPropagation"),
    stopImmediatePropagation: () => calls.add("stopImmediatePropagation"),
  };
  for (const { type, fn } of listeners) {
    if (type === "drop" && !calls.has("stopImmediatePropagation")) fn(event);
  }
  return calls;
}

for (const [who, options, slug, allowed] of [
  ["a standard user", {}, "quarantine", true],
  ["a standard user", {}, "personal-files", true],
  ["a standard user", {}, "common-files", true],
  ["a standard user", {}, "appraisal", false],
  ["a standard user", {}, "archive", false],
  ["a user with no roles", { roles: [] }, "appraisal", false],
  ["an administrator", { isAdmin: true }, "appraisal", true],
  ["a SuperUser", { roles: ["StandardUser", "SuperUser"] }, "archive", true],
]) {
  test(`${who} ${allowed ? "can" : "cannot"} drop files in ${slug}`, async () => {
    await open({ ...options, slug });
    const calls = drop();
    assert.equal(popups.length, allowed ? 0 : 1, "the message is there as soon as the file lands");
    assert.ok(calls.has("preventDefault"), "the browser does not open the file");
    await settle();
    assert.equal(uploads.length, allowed ? 1 : 0);
  });
}

test("the message says where to upload instead", async () => {
  await open({ slug: "appraisal" });
  drop();
  assert.equal(popups[0].title, "You do not have permission to upload to this workspace");
  assert.equal(popups[0].type, "warning");
  assert.match(popups[0].content, /Quarantine workspace instead/);
});

test("the user record that Cells keeps is left as it was", async () => {
  await open({ roles: ["Archivists", "SuperUser"], slug: "appraisal" });
  drop();
  await settle();
  assert.deepEqual(pydio.user.idmUser, {
    Roles: [{ Label: "Archivists" }, { Label: "SuperUser" }],
  });
});

test("a SuperUser can drop files straight after changing workspace", async () => {
  await open({ roles: ["SuperUser"], slug: "quarantine" });
  await open({ roles: ["SuperUser"], slug: "appraisal" }, { answered: false });
  drop();
  await settle();
  assert.equal(uploads.length, 1);
});

test("the next person to sign in does not inherit the answer", async () => {
  await open({ roles: ["SuperUser"], slug: "appraisal" });
  await open(null);
  await open({ id: "alex", slug: "appraisal" }, { answered: false });
  drop();
  assert.equal(popups.length, 1);
});

test("a role taken away counts from the next time the roles are read", async () => {
  await open({ roles: ["SuperUser"], slug: "appraisal" });
  await open({ roles: ["StandardUser"], slug: "appraisal" });
  drop();
  assert.equal(popups.length, 1);
});

test("while the roles cannot be read only administrators can drop files outside the upload areas", async () => {
  await open({ slug: "appraisal", roles: ["SuperUser"], unreadable: true });
  drop();
  assert.equal(popups.length, 1);
  await open({ slug: "quarantine", unreadable: true });
  drop();
  await open({ slug: "appraisal", isAdmin: true, unreadable: true });
  drop();
  await settle();
  assert.equal(uploads.length, 2);
  assert.equal(popups.length, 1);
});

test("moving files between folders by dragging is left to Cells", async () => {
  await open({ slug: "appraisal" });
  assert.deepEqual([...drop(["application/json"])], []);
  assert.equal(popups.length, 0);
});

test("an upload link opened by a visitor takes files whatever its folder is called", async () => {
  pydio.Parameters.set("MINISITE", "abc123");
  await open({ id: "visitor", slug: "deposit-here" }, { answered: false });
  assert.equal(waiting.length, 0, "no roles are asked for");
  drop();
  await settle();
  assert.equal(uploads.length, 1);
  assert.equal(popups.length, 0);
});
