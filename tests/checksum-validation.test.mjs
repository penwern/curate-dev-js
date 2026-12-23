import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, mock, test } from "node:test";
import plugin from "../src/js/core/UploadInterceptor/plugins/ChecksumValidation/ChecksumValidation.js";

// The worker pool outlives a single test, so its timers stay faked for the whole file.
mock.timers.enable({ apis: ["setTimeout", "setInterval"] });

const VERIFIED = "✓ Integrity verified";
const COMPROMISED = "X Integrity compromised";
const THRESHOLD = 10;
const PART = 4;

const md5 = (data) => createHash("md5").update(data).digest();
// What S3 stores as the ETag of a file sent in parts.
function multipartEtag(text) {
  const parts = text.match(new RegExp(`[^]{1,${PART}}`, "g"));
  return `${md5(Buffer.concat(parts.map(md5))).toString("hex")}-${parts.length}`;
}

let stored; // path -> node as /a/tree/stats returns it
let written; // [node uuid, namespace, value]
let lookups;

globalThis.Worker = class {
  async postMessage({ file }) {
    try {
      const hash = md5(Buffer.from(await file.arrayBuffer())).toString("hex");
      this.onmessage({ data: { status: "complete", hash } });
    } catch (error) {
      this.onerror({ message: error.message });
    }
  }
  terminate() {}
};
globalThis.PydioApi = {
  getMultipartThreshold: () => THRESHOLD,
  getMultipartPartSize: () => PART,
};
globalThis.Curate = {
  workspaces: { getOpenWorkspace: () => "quarantine" },
  api: {
    async fetchCurate(url, method, body) {
      if (url === "/a/tree/stats" && method === "POST") {
        const node = stored[body.NodePaths[0]];
        lookups.push(body.NodePaths[0]);
        return { Nodes: node ? [{ Path: body.NodePaths[0], ...node }] : [] };
      }
      if (url === "/a/user-meta/update" && method === "PUT" && body.Operation === "PUT") {
        for (const m of body.MetaDatas) {
          written.push([m.NodeUuid, m.Namespace, JSON.parse(m.JsonValue)]);
        }
        return {};
      }
      throw new Error(`unexpected request: ${method} ${url}`);
    },
  },
};

beforeEach((t) => {
  for (const level of ["log", "warn", "error"]) t.mock.method(console, level, () => {});
  stored = {};
  written = [];
  lookups = [];
});

function node(Uuid, Etag) {
  // Both keys are there once the server's own scans have finished with the file.
  return {
    Uuid,
    Etag,
    MetaStore: { "usermeta-premis-data": "[]", "usermeta-virus-scan-first": '"clean"' },
  };
}

function uploaded(text, { url = "https://curate.test/io/quarantine/a.txt?sig", ...item } = {}) {
  return {
    _label: "a.txt",
    _targetNode: { _path: "/" },
    _file: new Blob([text]),
    xhr: { responseURL: url },
    ...item,
  };
}

async function complete(item) {
  await plugin.hooks.onUploadComplete(item);
  await advance(5000);
}

async function advance(ms) {
  mock.timers.tick(ms);
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
}

const integrity = (uuid, value) => [uuid, "usermeta-file-integrity", value];

test("a file stored exactly as sent is marked verified, and only that field is written", async () => {
  stored["quarantine/a.txt"] = node("n1", md5("hello").toString("hex"));
  await complete(uploaded("hello"));
  assert.deepEqual(written, [integrity("n1", VERIFIED)]);
});

test("a file stored with different contents is marked compromised", async () => {
  stored["quarantine/a.txt"] = node("n1", md5("hellO").toString("hex"));
  await complete(uploaded("hello"));
  assert.deepEqual(written, [integrity("n1", COMPROMISED)]);
});

test("a large file is checked part by part, from the exact size Cells starts to split at", async () => {
  for (const text of ["x".repeat(THRESHOLD), "0123456789abcdef!"]) {
    written.length = 0;
    stored["quarantine/a.txt"] = node("n1", multipartEtag(text));
    await complete(uploaded(text));
    assert.deepEqual(written, [integrity("n1", VERIFIED)], `${text.length} bytes`);
  }
});

test("a checksum the server is still working out is asked for again, not judged", async () => {
  stored["quarantine/a.txt"] = node("n1", "temporary");
  await complete(uploaded("hello"));
  assert.deepEqual(written, []);
  stored["quarantine/a.txt"].Etag = md5("hello").toString("hex");
  await advance(2000);
  assert.deepEqual(written, [integrity("n1", VERIFIED)]);
});

test("a file renamed on upload is looked up under the name it was stored as", async () => {
  stored["quarantine/Box 1/a-1 é.txt"] = node("renamed", md5("hello").toString("hex"));
  stored["quarantine/a.txt"] = node("other", md5("other").toString("hex"));
  await complete(
    uploaded("hello", {
      url: "https://curate.test/io/quarantine/Box%201/a-1%20%C3%A9.txt?X-Amz-Signature=1",
    }),
  );
  assert.deepEqual(written, [integrity("renamed", VERIFIED)]);
});

test("without a stored address, the path is built from the folder upload in composed form", async () => {
  const file = new Blob(["hello"]);
  file.webkitRelativePath = "Cafe\u0301/old.txt";
  await complete(
    uploaded("hello", {
      url: "",
      _file: file,
      _label: "a.txt",
      _targetNode: { _path: "/Accession 1/" },
    }),
  );
  assert.deepEqual(lookups, ["quarantine/Accession 1/Caf\u00e9/a.txt"]);
});

test("no verdict is written when the file cannot be read or is not found", async () => {
  stored["quarantine/a.txt"] = node("n1", md5("hello").toString("hex"));
  const unreadable = { size: 5, arrayBuffer: () => Promise.reject(new Error("file moved")) };
  await complete(uploaded("hello", { _file: unreadable }));
  assert.deepEqual(lookups, []);

  delete stored["quarantine/a.txt"];
  await complete(uploaded("hello"));
  assert.deepEqual(lookups, ["quarantine/a.txt"]);
  assert.deepEqual(written, []);
});
