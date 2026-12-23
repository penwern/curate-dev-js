import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

globalThis.window = { location: { origin: "https://curate.test" } };
const mapped = (mapping_id, curate_field) => ({ mapping_id, curate_field, action: "mapped" });

await import("../src/js/web-components/calm-integration-ui/main.js");

beforeEach((t) => t.mock.method(console, "error", () => {}));

for (const [name, tag] of [
  ["pure", "metadata-mapping-tab-content"],
  ["calm", "calm-metadata-mapping-tab-content"],
]) {
  await import(`../src/js/web-components/${name}-integration-ui/metadata-mapping-tab-content.js`);

  const setup = (failOn) => {
    const calls = [];
    const events = [];
    const tab = new (customElements.get(tag))();
    const record = (method) =>
      async function (...args) {
        calls.push([method, ...args]);
        if (method === failOn) throw new Error("server said no");
        return { mapping_id: 90 + calls.length };
      };
    tab.apiService = {
      addMetadataMapping: record("add"),
      deleteMetadataMapping: record("delete"),
    };
    tab.dispatchEvent = (event) => events.push([event.type, event.detail?.message]);
    tab.fieldMappings = {
      title: [mapped(1, "dc-title"), mapped(2, "isadg-title")],
      date: [mapped(3, "dc-date")],
    };
    tab._currentFieldToMap = { id: "title", name: "title" };
    const save = (action, ...fields) => {
      tab._currentDialogAction = action;
      tab._selectedCurateFields = new Set(fields);
      return tab._saveMappingFromDialog();
    };
    return { tab, calls, events, save };
  };

  test(`${name}: adding a mapping leaves the ones already there alone`, async () => {
    const { tab, calls, events, save } = setup();
    await save("mapped", "dc-alternative");
    assert.deepEqual(calls, [["add", "title", "dc-alternative", "mapped"]]);
    assert.deepEqual(
      tab.fieldMappings.title.map((m) => m.curate_field),
      ["dc-title", "isadg-title", "dc-alternative"],
    );
    assert.deepEqual(tab.fieldMappings.date, [mapped(3, "dc-date")]);
    assert.ok(events.some(([type]) => type === "show-success"));
  });

  test(`${name}: rejecting a field removes that field's mappings and no others`, async () => {
    const { tab, calls, save } = setup();
    await save("rejected");
    assert.deepEqual(calls, [
      ["delete", 1],
      ["delete", 2],
      ["add", "title", null, "rejected"],
    ]);
    assert.deepEqual(tab.fieldMappings.date, [mapped(3, "dc-date")]);
  });

  test(`${name}: a mapping that was not saved is shown as an error, not added to the page`, async () => {
    const { tab, events, save } = setup("add");
    await save("mapped", "dc-alternative");
    assert.deepEqual(events, [["show-error", "Failed to save mapping: server said no"]]);
    assert.equal(tab.fieldMappings.title.length, 2);
    assert.ok(tab._currentFieldToMap, "the dialog stays open");
  });
}

test("calm: harvest settings that were not saved are shown as an error", async () => {
  const app = new (customElements.get("calm-integration-interface"))();
  const shown = [];
  app._showError = (message) => shown.push(["error", message]);
  app._showSuccess = (message) => shown.push(["success", message]);
  app.queryFilters = [{ field: "title", condition: "contains", value: "maps" }];
  let sent;
  app.apiService = {
    async saveAutomatedHarvestConfig(criteria) {
      sent = criteria;
      throw new Error("server said no");
    },
  };
  await app.saveConfiguration();
  assert.deepEqual(sent, [{ field: "title", condition: "contains", value: "maps" }]);
  assert.deepEqual(shown, [["error", "Failed to save configuration: server said no"]]);
});
