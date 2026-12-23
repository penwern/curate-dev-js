import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const ORIGIN = "https://curate.test";
const CONFIGS = `${ORIGIN}/api/v1/preservation-configs`;
globalThis.window = { location: { origin: ORIGIN } };
const { default: ConfigManager } =
  await import("../src/js/web-components/preservation-go-configs-menu/preservation-go-configs-menu.js");

// Every value here is the opposite of the editor's own fallback, so a value the editor
// loses on the way comes back wrong instead of right by luck.
const film = {
  id: 7,
  name: "Film",
  description: "Film scans",
  compress_aip: true,
  a3m_config: {
    normalize: false,
    transcribe_files: false,
    thumbnail_mode: 3,
    extract_packages: true,
    delete_packages_after_extraction: true,
    examine_contents: true,
    assign_uuids_to_directories: false,
    generate_transfer_structure_report: false,
    document_empty_directories: false,
    identify_transfer: false,
    identify_submission_and_metadata: false,
    identify_before_normalization: false,
    perform_policy_checks_on_originals: false,
    perform_policy_checks_on_preservation_derivatives: false,
    perform_policy_checks_on_access_derivatives: false,
  },
};
const standard = { id: 1, name: "Default", description: "", a3m_config: {} };

let saved; // what the server holds
let writes; // every request that is not a read
let popups;
let refuse; // status to answer writes with, when set

beforeEach((t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "info", () => {});
  saved = structuredClone([standard, film]);
  writes = [];
  popups = [];
  refuse = null;
  const storage = new Map();
  globalThis.localStorage = globalThis.sessionStorage = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  };
  globalThis.PydioApi = { _PydioRestClient: { getOrUpdateJwt: async () => "session-token" } };
  globalThis.Curate = {
    ui: {
      modals: {
        curatePopup: (props, callbacks = {}) => ({ fire: () => popups.push({ props, callbacks }) }),
      },
    },
  };
  globalThis.fetch = async (url, { method = "GET", headers, body } = {}) => {
    assert.equal(new Headers(headers).get("authorization"), "Bearer session-token");
    if (method === "GET" && url === CONFIGS) return Response.json(structuredClone(saved));
    if (!url.startsWith(CONFIGS)) throw new Error(`unexpected request: ${method} ${url}`);
    const sent = body && JSON.parse(body);
    writes.push({ method, url, body: sent });
    if (refuse) return new Response("{}", { status: refuse });
    if (method === "POST") {
      saved.push({ ...sent, id: 12 });
      return Response.json({ id: 12 }, { status: 201 });
    }
    const at = saved.findIndex((c) => url === `${CONFIGS}/${c.id}`);
    if (method === "PUT") return Response.json((saved[at] = sent));
    if (method === "DELETE") {
      saved.splice(at, 1);
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected request: ${method} ${url}`);
  };
});

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

async function open(selectedId) {
  const editor = new ConfigManager();
  await settle();
  assert.equal(editor.configs.length, saved.length);
  editor.selectConfig(selectedId);
  return editor;
}

test("changing one setting saves that setting and leaves every other one as it was", async () => {
  for (const [key, value, expected] of [
    ["transcribe_files", true, { a3m_config: { ...film.a3m_config, transcribe_files: true } }],
    ["compress_aip", false, { compress_aip: false }],
    [
      "packages",
      "extract_keep",
      { a3m_config: { ...film.a3m_config, delete_packages_after_extraction: false } },
    ],
  ]) {
    saved = structuredClone([standard, film]);
    writes = [];
    const editor = await open(7);
    editor.startEdit();
    editor.setValue(key, value);
    await editor.saveConfig();
    assert.deepEqual(writes, [
      { method: "PUT", url: `${CONFIGS}/7`, body: { ...film, ...expected } },
    ]);
    assert.equal(editor.mode, "view");
  }
});

test("renaming a config does not touch its settings", async () => {
  const editor = await open(7);
  editor.startEdit();
  editor.setDetail("name", "Film and video");
  await editor.saveConfig();
  assert.deepEqual(writes[0].body, { ...film, name: "Film and video" });
});

test("a copy is saved as a new config and the original is not written to", async () => {
  const editor = await open(7);
  editor.startCreate(true);
  editor.setDetail("description", "A second one");
  await editor.saveConfig();
  const { id: _id, ...copy } = film;
  assert.deepEqual(writes, [
    {
      method: "POST",
      url: CONFIGS,
      body: { ...copy, name: "Copy of Film", description: "A second one" },
    },
  ]);
  assert.equal(editor.selectedId, 12);
});

test("a refused save says so and keeps what was typed", async () => {
  for (const start of ["startEdit", "startCreate"]) {
    popups = [];
    const editor = await open(7);
    refuse = 500;
    editor[start]();
    editor.setDetail("name", "Typed name");
    editor.setValue("normalize", true);
    await editor.saveConfig();
    assert.deepEqual(
      popups.map((p) => p.props.type),
      ["error"],
    );
    assert.equal(editor.isEditing, true);
    assert.equal(editor.draft.name, "Typed name");
    assert.equal(editor.draft.values.normalize, true);
    assert.equal(editor.canSave, true, "the save can be tried again");
    refuse = null;
  }
});

test("the default config can be neither edited nor deleted", async () => {
  const editor = await open(1);
  editor.startEdit();
  assert.equal(editor.isEditing, false);
  editor.deleteConfig(editor.selectedConfig);
  assert.deepEqual(
    popups.map((p) => [p.props.type, p.callbacks.onOk]),
    [["error", undefined]],
  );
  assert.deepEqual(writes, []);
});

test("a config is deleted only after OK, and a refused delete is shown", async () => {
  const editor = await open(7);
  editor.deleteConfig(editor.selectedConfig);
  await settle();
  assert.deepEqual(writes, []);

  refuse = 500;
  await popups[0].callbacks.onOk();
  assert.equal(popups[1].props.type, "error");
  assert.ok(editor.configs.some((c) => c.id === 7));

  refuse = null;
  writes = [];
  await popups[0].callbacks.onOk();
  assert.deepEqual(writes, [{ method: "DELETE", url: `${CONFIGS}/7`, body: undefined }]);
  assert.deepEqual(
    editor.configs.map((c) => c.id),
    [1],
  );
});

test("unsaved changes are dropped only after OK", async () => {
  const editor = await open(7);
  editor.startEdit();
  editor.setDetail("description", "half typed");
  editor.selectConfig(1);
  assert.equal(editor.draft.description, "half typed");
  assert.equal(editor.selectedId, 7);
  popups[0].callbacks.onOk();
  assert.equal(editor.draft, null);
  assert.equal(editor.selectedId, 1);
});
