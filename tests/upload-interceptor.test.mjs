import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import interceptor from "../src/js/core/UploadInterceptor/UploadInterceptor.js";

const UploadInterceptor = interceptor.constructor;
let sent;

beforeEach((t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  sent = [];
  // Cells' own upload item, reduced to the parts the interceptor touches.
  class UploadItem {
    constructor(label) {
      this._label = label;
    }
    uploadPresigned(...args) {
      sent.push({ item: this, args });
      return Promise.resolve(`stored ${this._label}`);
    }
    setStatus(status) {
      [...(this._observers?.status || [])].forEach((observer) => observer(status));
    }
  }
  globalThis.UploaderModel = { UploadItem };
});

async function install(...plugins) {
  const system = new UploadInterceptor();
  plugins.forEach((hooks, i) => system.register({ name: `plugin ${i}`, hooks }));
  await new Promise((resolve) => setImmediate(resolve));
  return new UploaderModel.UploadItem("letter.pdf");
}

const fails = () => {
  throw new Error("plugin fault");
};

test("an allowed file is uploaded once by Cells itself, and Cells gets its own result", async () => {
  const seen = [];
  const item = await install({ beforeUpload: (i) => void seen.push(i) });
  assert.equal(await item.uploadPresigned("progress", 5), "stored letter.pdf");
  assert.deepEqual(sent, [{ item, args: ["progress", 5] }]);
  assert.deepEqual(seen, [item]);
});

test("a blocked file is not sent, and the caller is told rather than left waiting", async () => {
  const item = await install({ beforeUpload: () => true }, { beforeUpload: () => false });
  await assert.rejects(item.uploadPresigned(), /blocked/i);
  assert.equal(sent.length, 0);
});

test("a check that breaks blocks the file instead of letting it through unchecked", async () => {
  const item = await install({ beforeUpload: fails });
  await assert.rejects(item.uploadPresigned(), /blocked/i);
  assert.equal(sent.length, 0);
});

test("a finished upload is reported to every plugin once, even if one of them breaks", async () => {
  const seen = [];
  const item = await install(
    { onStatusChange: fails, onUploadComplete: fails },
    {
      onStatusChange: (_item, status) => seen.push(status),
      onUploadComplete: (i) => seen.push(["complete", i._label]),
      onUploadError: () => seen.push("error"),
    },
  );
  assert.equal(await item.uploadPresigned(), "stored letter.pdf");
  item.setStatus("loading");
  item.setStatus("loaded");
  item.setStatus("loaded");
  assert.deepEqual(seen, ["loading", "loaded", ["complete", "letter.pdf"]]);
});

test("a failed upload is reported as an error, never as complete", async () => {
  const seen = [];
  const item = await install({
    onUploadComplete: () => seen.push("complete"),
    onUploadError: (i) => seen.push(["error", i._label]),
  });
  await item.uploadPresigned();
  item.setStatus("error");
  item.setStatus("loaded");
  assert.deepEqual(seen, [["error", "letter.pdf"]]);
});
