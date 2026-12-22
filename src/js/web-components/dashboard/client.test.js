import { test } from "node:test";
import assert from "node:assert/strict";
import { getRecycleBin } from "./client.js";

test("a failed request reaches the caller once and is not also reported as unhandled", async (t) => {
  const names = ["window", "sessionStorage", "fetch"];
  const original = names.map((name) => [name, globalThis[name]]);
  const unhandled = [];
  const record = (error) => unhandled.push(error.message);
  process.on("unhandledRejection", record);
  t.after(() => {
    process.off("unhandledRejection", record);
    Object.assign(globalThis, Object.fromEntries(original));
  });
  globalThis.window = {
    CURATE_API_TOKEN: "token",
    location: { origin: "https://curate.example" },
  };
  globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return new Response("", { status: 404, statusText: "Not Found" });
  };

  await assert.rejects(getRecycleBin("common-files"), /API 404/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(unhandled, []);

  await assert.rejects(getRecycleBin("common-files"), /API 404/);
  assert.equal(requests, 2, "a failed request must not stay in the in-flight cache");
});
