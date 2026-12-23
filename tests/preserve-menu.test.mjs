import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(
  new URL("../src/js/core/CustomPreservationConfigs.js", import.meta.url),
  "utf8",
);
const HOOK = "https://curate.test/a/scheduler/hooks/preserve";

function page({ answer = { ok: true, status: 200 }, token = async () => "tok", hook = true } = {}) {
  const sent = [];
  const messages = [];
  const timers = [];
  const clicks = { body: 0 };
  const element = () => ({
    style: {},
    on: {},
    parts: {},
    addEventListener(name, fn) {
      this.on[name] = fn;
    },
    querySelector(selector) {
      return (this.parts[selector] ??= element());
    },
  });
  const configs = [
    { id: 5, name: "Images" },
    { id: 7, name: "Video" },
    { id: 9, name: "Not pinned" },
  ];
  const sandbox = {
    window: { location: { origin: "https://curate.test" }, addEventListener() {} },
    sessionStorage: { getItem: () => JSON.stringify(configs) },
    localStorage: { getItem: (id) => (id === "9" ? null : '{"bookmarked":true}') },
    document: {
      createElement: element,
      addEventListener() {},
      querySelector: () => element(),
      body: {
        click() {
          clicks.body++;
          sandbox.pydio._dataModel._selectedNodes = [];
        },
      },
    },
    setTimeout: (fn) => timers.push(fn),
    console: { info() {}, error() {}, log() {} },
    PydioApi: { _PydioRestClient: { getOrUpdateJwt: token } },
    PydioCore: { Action: class {} },
    Curate: { workspaces: { getOpenWorkspace: () => "appraisal" } },
    pydio: {
      user: {},
      _dataModel: { _selectedNodes: [{ _path: "/a.tif" }, { _path: "/b.tif" }] },
      getController: () => ({ updateGuiActions() {} }),
      displayMessage: (...message) => messages.push(message),
    },
    fetch: async (url, options) => {
      sent.push({ url, body: JSON.parse(options.body) });
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  vm.runInNewContext(source, sandbox);
  sandbox.syncPreserveHook({ querySelector: () => (hook ? {} : null) });

  function pinnedItems() {
    const added = [];
    const preserve = { innerText: "Preserve" };
    sandbox.addPreservationWorkflows({
      querySelectorAll: () => [preserve],
      insertBefore: (item) => added.push(item),
    });
    timers.splice(0).forEach((fn) => fn());
    return added.slice(1); // the first is "Preservation Configs"
  }
  return { sandbox, sent, messages, clicks, pinnedItems };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("choosing a pinned config preserves the selection with it and closes the menu", async () => {
  const { pinnedItems, sent, clicks } = page();
  const [images, video] = pinnedItems();
  video.on.click();
  await settle();
  assert.deepEqual(sent, [
    {
      url: HOOK,
      body: {
        Paths: ["appraisal/a.tif", "appraisal/b.tif"],
        JobParameters: { ConfigId: "7" },
      },
    },
  ]);
  assert.equal(clicks.body, 1);
  images.on.click();
  await settle();
  assert.equal(sent[1].body.JobParameters.ConfigId, "5", "each item starts its own config");
});

for (const hook of [true, false]) {
  const route = hook ? "scheduler" : "watcher";
  for (const [status, message] of [
    [401, "Preservation request rejected: sign in again and retry"],
    [403, "You do not have permission to preserve: appraisal/a.tif, appraisal/b.tif"],
    [404, "Preservation request failed (HTTP 404)"],
    [500, "Preservation request failed (HTTP 500)"],
  ]) {
    test(`${route}: an answer of ${status} is shown to the user`, async () => {
      const { sandbox, messages } = page({ hook, answer: { ok: false, status } });
      await sandbox.submitPreservationRequest("1");
      assert.deepEqual(messages, [["ERROR", message]]);
    });
  }

  test(`${route}: a request that never arrives is shown to the user`, async () => {
    const { sandbox, messages } = page({ hook, answer: new Error("Failed to fetch") });
    await sandbox.submitPreservationRequest("1");
    assert.deepEqual(messages, [["ERROR", "Preservation request failed: network error"]]);
  });

  test(`${route}: an expired session is shown to the user and nothing is sent`, async () => {
    const token = async () => {
      throw new Error("no user");
    };
    const { sandbox, messages, sent } = page({ hook, token });
    await sandbox.submitPreservationRequest("1");
    assert.deepEqual(messages, [
      ["ERROR", "Preservation request rejected: sign in again and retry"],
    ]);
    assert.deepEqual(sent, []);
  });
}

test("scheduler: an accepted request is not reported as failed, whatever the answer holds", async () => {
  const answer = {
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError("Unexpected end of JSON input");
    },
  };
  const { sandbox, messages } = page({ answer });
  await sandbox.submitPreservationRequest("1");
  assert.deepEqual(messages, []);
});

test("watcher: a refusal names the file it was about", async () => {
  const answer = { ok: false, status: 403, json: async () => ({ path: "appraisal/b.tif" }) };
  const { sandbox, messages } = page({ hook: false, answer });
  await sandbox.submitPreservationRequest("1");
  assert.deepEqual(messages, [
    ["ERROR", "You do not have permission to preserve: appraisal/b.tif"],
  ]);
});
