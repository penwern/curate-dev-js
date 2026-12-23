import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import CurateInfoPanel from "../src/js/core/CurateFunctions/CurateInfoPanel.js";

// Everything ships as one script, run from top to bottom inside the Cells page. An error while
// one module loads stops every module after it, so these tests cover the ways that can happen.

const entry = fileURLToPath(new URL("../src/js/index.js", import.meta.url));
const code = (file) =>
  readFileSync(file, "utf8")
    .replace(/\/\*[^]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
const imports = (file) =>
  [...code(file).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.[^"']+)["']/g)].map(([, path]) =>
    fileURLToPath(new URL(path, `file://${file}`)),
  );

function shippedModules() {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    imports(file).forEach((path) =>
      visit(
        ["", ".js", ".jsx"].map((ext) => path + ext).find((p) => /\.\w+$/.test(p) && existsSync(p)),
      ),
    );
  };
  visit(entry);
  return [...seen];
}

test("no two shipped modules define the same element, which would stop the whole script", () => {
  const definedIn = new Map();
  for (const file of shippedModules()) {
    for (const [, name] of code(file).matchAll(/customElements\.define\(\s*["']([^"']+)["']/g)) {
      definedIn.set(name, [...(definedIn.get(name) || []), file]);
    }
  }
  assert.ok(definedIn.size > 50, `only ${definedIn.size} elements were found`);
  assert.deepEqual(
    [...definedIn].filter(([, files]) => files.length > 1),
    [],
  );
});

test("the modules others depend on load first", () => {
  const order = imports(entry);
  const at = (path) => {
    const index = order.findIndex((file) => file.endsWith(path));
    assert.notEqual(index, -1, `${path} is not loaded`);
    return index;
  };
  // Cells redirects away from a custom page unless this is in place before anything else runs.
  assert.equal(at("core/RouteProtection.js"), 0);
  // window.Curate has to exist before the modules that read it while they load.
  assert.ok(at("CurateFunctions/CurateFunctions.js") < at("info-panel-cards/index.js"));
  assert.ok(at("CurateFunctions/CurateFunctions.js") < at("core/CustomPreservationConfigs.js"));
  // A custom page opened from its address needs its element to be defined already.
  for (const file of order.filter((path) => path.includes("/web-components/"))) {
    assert.ok(order.indexOf(file) < at("custom-pages/index.js"), file);
  }
});

test("a side panel card whose check breaks is left out, and the other cards still show", (t) => {
  const shown = [];
  const state = { TEMPLATES: [{ COMPONENT: "Cells.Preview", WEIGHT: 10 }], DATA: {} };
  // The list of cards is the eleventh hook of Cells' own side panel component, "Tp".
  let hook = { memoizedState: state, queue: { dispatch: (next) => shown.push(next) } };
  for (let i = 0; i < 10; i++) hook = { next: hook };
  const panel = { __reactFiber$1: { return: { type: { name: "Tp" }, memoizedState: hook } } };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.document = { getElementById: () => panel, querySelector: () => null };
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.requestAnimationFrame = () => 1;
  const file = { isLeaf: () => true };
  globalThis.window = { pydio: { _dataModel: { _selectedNodes: [file] } } };

  const card = (name, condition, weight) =>
    CurateInfoPanel.registerCard({ namespace: "Test", name, component() {}, condition, weight });
  card("Broken", () => file.missing.property, 1);
  card("Hidden", () => false, 2);
  card("Premis", (node) => node === file, 20);
  t.mock.timers.tick(0);

  assert.deepEqual(
    shown.at(-1).TEMPLATES.map((template) => template.COMPONENT),
    ["Cells.Preview", "Test.Premis"],
  );
});
