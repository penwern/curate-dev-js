import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import vm from "node:vm";

// Names people really use: each must appear on screen exactly as it was typed.
const NAMES = ["Maps & Plans <1900>", '12" records "live"', "O'Brien <b>papers</b>", "&amp; sons"];

// Just enough of an element to record what is put in it. Parts are found by selector.
class El {
  constructor() {
    Object.assign(this, { style: {}, attributes: {}, children: [], on: {}, html: "" });
    this.classList = { add() {}, contains: () => false };
    this.dataset = {};
    this.parts = {};
  }
  set innerHTML(html) {
    this.html = html;
    this.parts = {};
  }
  get innerHTML() {
    return this.html;
  }
  addEventListener(name, fn) {
    this.on[name] = fn;
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
    if (name.startsWith("data-")) this.dataset[name.slice(5)] = value;
  }
  appendChild(child) {
    this.children.push(child);
  }
  querySelector(selector) {
    return (this.parts[selector] ??= new El());
  }
  querySelectorAll(selector) {
    const count = this.html.split(`class="${selector.slice(1)}"`).length - 1;
    return (this.parts[`all ${selector}`] ??= Array.from({ length: count }, () => new El()));
  }
}

globalThis.window = { location: { origin: "https://curate.test" } };
globalThis.HTMLElement = class extends El {
  attachShadow() {
    this.shadowRoot = new El();
    return this.shadowRoot;
  }
};
const registered = {};
globalThis.customElements = { define: (name, type) => (registered[name] = type) };
await import("../src/js/web-components/oai-harvest-updates.js");
await import("../src/js/web-components/dip-slug-resolver.js");

beforeEach(() => {
  globalThis.document = { createElement: () => new El() };
});

for (const name of NAMES) {
  test(`a menu item is labelled ${name}`, () => {
    const page = {
      window: { addEventListener() {} },
      document: { createElement: () => new El() },
    };
    vm.runInNewContext(
      readFileSync(new URL("../src/js/core/CustomPreservationConfigs.js", import.meta.url), "utf8"),
      page,
    );
    const item = page.createMenuItem(name, "mdi-console");
    assert.equal(item.querySelector('[role="menuLabel"]').textContent, name);
    assert.ok(!item.innerHTML.includes(name));
  });

  test(`the missing descriptions list shows a file called ${name}`, () => {
    const list = new registered["dip-slug-resolver"]();
    const nodes = [{ _path: `/one/${name}` }, { _path: `/two/${name}` }];
    list.setNodes(nodes);
    const rows = list.shadowRoot.querySelectorAll(".file-item");
    assert.deepEqual(
      rows.map((row) => row.querySelector(".file-name").textContent),
      nodes.map((node) => node._path),
    );
    assert.ok(!list.shadowRoot.innerHTML.includes(name));

    let linking;
    document.createElement = () => ({ setNode: (n) => (linking = n), addEventListener() {} });
    globalThis.Curate = {
      ui: {
        modals: {
          curatePopup: (_props, { afterLoaded }) => ({ fire: () => afterLoaded(new El()) }),
        },
      },
    };
    rows[1].querySelector(".link-button").on.click();
    assert.equal(linking, nodes[1], "each button links the file on its own row");
  });

  test(`the harvest status shows a record called ${name}`, () => {
    const status = new registered["oai-harvest-status"]();
    const container = status.shadowRoot.querySelector(".status-container");
    const node = {
      _label: name,
      _metadata: new Map([
        ["uuid", "u1"],
        ["usermeta-import-oai-link-id", name],
        ["usermeta-import-oai-repo-url", `https://repo.test/?q=${name}`],
      ]),
    };
    status.addToQueue(node);
    const [card] = container.children;
    const shown = (selector) => {
      const { textContent, title } = card.querySelector(selector);
      return [textContent, title];
    };
    const text = (value) => [value, value];
    assert.deepEqual(shown(".status-title"), text(`Queued: ${name}`));
    assert.deepEqual(shown(".status-details"), text(`Repository: https://repo.test/?q=${name}`));
    assert.deepEqual(shown(".node-title"), text(`Node: ${name}`));
    assert.ok(!card.innerHTML.includes(name));

    status.updateProcessStatus(`u1-${name}`, "error", `Failed to harvest ${name}`, name, 100);
    assert.equal(container.children.length, 1, "the same card is updated");
    assert.deepEqual(shown(".status-title"), text(`Failed to harvest ${name}`));
  });
}
