const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const source = fs
  .readFileSync(
    path.join(__dirname, "../src/js/core/validation/MetadataValidationManager.js"),
    "utf8",
  )
  .replace(/^import .*;\r?\n/gm, "")
  .replace(
    "export default MetadataValidationManager;",
    "globalThis.Manager = MetadataValidationManager;",
  );

function setup() {
  const attrs = new Map();
  const classes = new Set();
  const saveButton = {
    textContent: "Save",
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
    classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
    contains: (t) => t === saveButton || t === saveButton.child,
    child: {},
    insertAdjacentElement() {},
  };
  saveButton.closest = () => saveButton;
  saveButton.child.closest = () => saveButton;
  const timers = new Map();
  let timerId = 0;
  const listeners = [];
  const document = {
    addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
    removeEventListener: (type, fn) => {
      const i = listeners.findIndex((l) => l.fn === fn && l.type === type);
      if (i >= 0) listeners.splice(i, 1);
    },
    contains: () => true,
    getElementById: () => null,
    querySelectorAll: (sel) => (sel === "button" ? [saveButton] : []),
    createElement: () => ({
      style: {},
      addEventListener() {},
      remove() {},
      get nextElementSibling() {
        return saveButton;
      },
    }),
    head: { appendChild() {} },
  };
  const ctx = {
    document,
    window: { pydio: { MessageHash: { "meta.user.15": "Save" } } },
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    console,
    setTimeout: (fn) => {
      timers.set(++timerId, fn);
      return timerId;
    },
    clearTimeout: (id) => timers.delete(id),
    globalThis: null,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(source, ctx);
  const delegator = { addEventListener: () => 1, removeEventListener() {} };
  const manager = new ctx.Manager({ delegator });
  let modals = 0;
  const showRealModal = manager.showValidationErrorsModal.bind(manager);
  manager.showValidationErrorsModal = () => modals++;
  manager.attach();
  const click = (target) => {
    const ev = {
      target,
      prevented: false,
      stopped: false,
      preventDefault() {
        this.prevented = true;
      },
      stopImmediatePropagation() {
        this.stopped = true;
      },
    };
    listeners.filter((l) => l.type === "click" && l.capture).forEach((l) => l.fn(ev));
    return ev;
  };
  return {
    manager,
    saveButton,
    attrs,
    classes,
    listeners,
    click,
    document,
    timers,
    modals: () => modals,
    window: ctx.window,
    showRealModal,
  };
}

function useDateValidator(manager) {
  let label = "creation";
  manager.validators.push({
    id: "aspace",
    watchFields: new Set(["date_label"]),
    validatedFields: new Set(["date_label"]),
    validate: (values) => (values.date_label ? null : "Date label is required"),
    getFirstError: (_field, result) => result,
  });
  manager._collectFieldElementsAndValues = () => ({
    values: { date_label: label },
    elementsByField: new Map([["date_label", null]]),
  });
  return (value) => {
    label = value;
  };
}

test("Save click is blocked and opens the modal while errors exist", () => {
  const t = setup();
  t.manager.errors.set("aspace:date_label", "Date label is required");
  t.manager._updateSaveIndicator();
  assert.equal(t.attrs.get("aria-disabled"), "true");
  assert.ok(t.classes.has("curate-validation-save-blocked"));
  const ev = t.click(t.saveButton.child);
  assert.ok(ev.prevented && ev.stopped);
  assert.equal(t.modals(), 1);
});

test("Save click passes through when there are no errors, and after errors clear", () => {
  const t = setup();
  let ev = t.click(t.saveButton);
  assert.ok(!ev.prevented && !ev.stopped);
  t.manager.errors.set("aspace:date_label", "x");
  t.manager._updateSaveIndicator();
  t.manager.errors.clear();
  t.manager._updateSaveIndicator();
  assert.equal(t.attrs.has("aria-disabled"), false);
  ev = t.click(t.saveButton);
  assert.ok(!ev.prevented);
  assert.equal(t.modals(), 0);
});

test("Clicks outside the Save button are never blocked", () => {
  const t = setup();
  t.manager.errors.set("aspace:date_label", "x");
  const ev = t.click({});
  assert.ok(!ev.prevented);
});

test("detach removes the listener", () => {
  const t = setup();
  t.manager.detach();
  assert.equal(t.listeners.length, 0);
});

test("replacement Save is blocked even while the cached button search is throttled", () => {
  const t = setup();
  t.manager.errors.set("aspace:date_label", "Date label is required");
  const replacement = { textContent: "Save" };
  replacement.closest = () => replacement;
  const child = { closest: () => replacement };
  t.document.contains = (element) => element !== t.saveButton;
  t.document.querySelectorAll = (selector) => (selector === "button" ? [replacement] : []);
  t.manager._lastSaveButtonSearchAt = Date.now();
  const ev = t.click(child);
  assert.ok(ev.prevented && ev.stopped);
  assert.equal(t.modals(), 1);
});

test("Save validates the latest edit before the debounce expires", () => {
  const t = setup();
  const setLabel = useDateValidator(t.manager);
  t.manager.validateAll();
  assert.equal(t.manager.hasErrors(), false);
  setLabel("");
  t.manager._scheduleValidation();
  assert.equal(t.timers.size, 1);
  const ev = t.click(t.saveButton.child);
  assert.ok(ev.prevented && ev.stopped);
  assert.equal(t.modals(), 1);
  assert.equal(t.timers.size, 0);
  assert.equal(t.manager._timer, null);
});

test("Save immediately accepts a corrected value despite stale errors", () => {
  const t = setup();
  const setLabel = useDateValidator(t.manager);
  setLabel("");
  t.manager.validateAll();
  assert.equal(t.manager.hasErrors(), true);
  setLabel("creation");
  t.manager._scheduleValidation();
  const ev = t.click(t.saveButton);
  assert.ok(!ev.prevented && !ev.stopped);
  assert.equal(t.manager.hasErrors(), false);
  assert.equal(t.modals(), 0);
  assert.equal(t.timers.size, 0);
});

test("unrelated clicks leave pending validation alone", () => {
  const t = setup();
  t.manager._scheduleValidation();
  const ev = t.click({ closest: () => ({ textContent: "Cancel" }) });
  assert.ok(!ev.prevented && !ev.stopped);
  assert.equal(t.timers.size, 1);
});

test("the error list shows field names and typed values as text, not HTML", () => {
  const t = setup();
  const shown = [];
  t.window.Curate = {
    ui: { modals: { curatePopup: (props) => ({ fire: () => shown.push(props.content) }) } },
  };
  t.manager.errors.set("aspace:<b>date</b>", `"<img src=x onerror='alert(1)'>" & co is not a date`);
  t.showRealModal();
  assert.equal(shown.length, 1);
  assert.ok(shown[0].includes("&lt;b&gt;date&lt;/b&gt;"), shown[0]);
  assert.ok(
    shown[0].includes(
      "&quot;&lt;img src=x onerror=&#039;alert(1)&#039;&gt;&quot; &amp; co is not a date",
    ),
    shown[0],
  );
});
