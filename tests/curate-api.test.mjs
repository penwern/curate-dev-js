import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import CurateApi from "../src/js/core/CurateFunctions/CurateApi.js";
import {
  resolveSubmissionContext,
  setSubmissionDeclaration,
} from "../src/js/core/SubmissionMetadata.js";

const ORIGIN = "https://curate.test";
const UPDATE = `PUT ${ORIGIN}/a/user-meta/update`;
const POLICIES = [
  { Action: "READ", Effect: "allow", Subject: "*" },
  { Action: "WRITE", Effect: "allow", Subject: "*" },
];

let requests;
let replies;

beforeEach((t) => {
  requests = [];
  replies = {};
  t.mock.method(console, "error", () => {});
  globalThis.window = { location: { origin: ORIGIN, href: `${ORIGIN}/ws-quarantine/` } };
  globalThis.PydioApi = { _PydioRestClient: { getOrUpdateJwt: async () => "session-token" } };
  globalThis.pydio = {
    user: { getPreference: () => "en-us" },
    ApiClient: { buildPresignedGetUrl: async (node) => `https://storage.test/io${node._path}?sig` },
  };
  globalThis.Curate = {
    api: CurateApi,
    workspaces: { getOpenWorkspace: () => "quarantine" },
  };
  // Answers only the requests a test expects. Anything else fails the test.
  globalThis.fetch = async (url, options = {}) => {
    const key = `${options.method || "GET"} ${url}`;
    const body = options.body === undefined ? undefined : JSON.parse(options.body);
    requests.push({ key, body, headers: new Headers(options.headers) });
    const reply = replies[key];
    if (!reply) throw new Error(`unexpected request: ${key}`);
    return typeof reply === "function" ? reply(body) : reply;
  };
});

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

function folder(uuid = "folder-1", path = "/Accession 1/Letters") {
  return {
    _path: path,
    _metadata: new Map([["uuid", uuid]]),
    getPath: () => path,
    isLeaf: () => false,
  };
}

test("a request goes to the page's own address with the signed-in user's token", async () => {
  replies[`POST ${ORIGIN}/a/tree/stats`] = json({ Nodes: [1] });
  const reply = await CurateApi.fetchCurate("/a/tree/stats", "POST", { NodePaths: ["a"] });
  assert.deepEqual(reply, { Nodes: [1] });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers.get("authorization"), "Bearer session-token");
  assert.deepEqual(requests[0].body, { NodePaths: ["a"] });
});

test("a GET carries no body, which the browser would refuse to send", async () => {
  replies[`GET ${ORIGIN}/a/config`] = json({});
  await CurateApi.fetchCurate("/a/config", "GET", { ignored: true });
  assert.equal(requests[0].body, undefined);
});

test("a refused request and a lost connection both reach the caller as errors", async () => {
  for (const status of [401, 403, 500]) {
    replies[UPDATE] = json({ Title: "no" }, status);
    await assert.rejects(CurateApi.fetchCurate("/a/user-meta/update", "PUT", {}), /not ok/);
  }
  replies[UPDATE] = () => {
    throw new TypeError("connection lost");
  };
  await assert.rejects(CurateApi.fetchCurate("/a/user-meta/update", "PUT", {}), /connection lost/);
});

test("saving metadata writes the fields it was given and nothing else", async () => {
  replies[UPDATE] = json({});
  await CurateApi.files.updateMetadata(folder("node-7"), {
    dc: [
      { field: "title", value: 'Letters, "A" to <B>' },
      { field: "creator", value: "" },
    ],
    isadg: [{ field: "dates", value: ["1901", "1902"] }],
  });
  assert.deepEqual(
    requests.map((r) => [r.key, r.body]),
    [
      [
        UPDATE,
        {
          Operation: "PUT",
          MetaDatas: [
            ["usermeta-dc-title", '"Letters, \\"A\\" to <B>"'],
            ["usermeta-dc-creator", '""'],
            ["usermeta-isadg-dates", '["1901","1902"]'],
          ].map(([Namespace, JsonValue]) => ({
            NodeUuid: "node-7",
            Namespace,
            JsonValue,
            Policies: POLICIES,
          })),
        },
      ],
    ],
  );
});

test("a failed metadata save is an error for the caller, not a quiet success", async () => {
  replies[UPDATE] = json({}, 500);
  await assert.rejects(
    CurateApi.files.updateMetadata(folder(), { dc: [{ field: "title", value: "x" }] }),
    /not ok/,
  );
});

test("new files each get their own metadata, whatever order the server answers in", async () => {
  replies[`POST ${ORIGIN}/a/tree/create`] = async ({ Nodes: [{ Path }] }) => {
    if (Path.endsWith("first.txt")) await new Promise((resolve) => setImmediate(resolve));
    return json({ Children: [{ Path }] });
  };
  replies[`POST ${ORIGIN}/a/meta/bulk/get`] = ({ NodePaths: [path] }) =>
    json({ Nodes: [{ Uuid: `uuid of ${path}` }] });
  replies[UPDATE] = () => json({});
  await CurateApi.files.createFiles({
    nodes: [
      { path: "quarantine/first.txt", dc: [{ field: "title", value: "First" }] },
      { path: "quarantine/second.txt", dc: [{ field: "title", value: "Second" }] },
    ],
  });
  const written = requests
    .filter((r) => r.key === UPDATE)
    .flatMap((r) => r.body.MetaDatas.map((m) => [m.NodeUuid, m.Namespace, m.JsonValue]));
  assert.deepEqual(written.sort(), [
    ["uuid of quarantine/first.txt", "usermeta-dc-title", '"First"'],
    ["uuid of quarantine/second.txt", "usermeta-dc-title", '"Second"'],
  ]);
});

test("file contents come from the signed link, and the token is not sent there", async () => {
  const link = "GET https://storage.test/io/a.csv?sig";
  replies[link] = new Response("id,title\n");
  assert.equal(await CurateApi.files.getFileData({ _path: "/a.csv" }), "id,title\n");
  assert.equal(requests[0].key, link);
  assert.equal(requests[0].headers.has("authorization"), false);
});

test("a refused download is an error, never the error page as file contents", async () => {
  replies["GET https://storage.test/io/a.csv?sig"] = new Response("<Error/>", { status: 403 });
  await assert.rejects(CurateApi.files.getFileData({ _path: "/a.csv" }), /not ok/);
});

test("declaring a submission writes one field on that folder, then updates the page", async () => {
  for (const enabled of [true, false]) {
    requests.length = 0;
    replies[UPDATE] = json({});
    const node = folder("folder-9");
    assert.equal(await setSubmissionDeclaration(node, enabled), enabled);
    assert.deepEqual(requests[0].body, {
      Operation: "PUT",
      MetaDatas: [
        {
          NodeUuid: "folder-9",
          Namespace: "usermeta-submission",
          JsonValue: String(enabled),
          Policies: POLICIES,
        },
      ],
    });
    assert.equal(node._metadata.get("usermeta-submission"), enabled);
  }
});

test("a failed submission save is reported and the page keeps the old value", async () => {
  replies[UPDATE] = json({}, 500);
  const node = folder();
  node._metadata.set("usermeta-submission", false);
  await assert.rejects(setSubmissionDeclaration(node, true), /not ok/);
  assert.equal(node._metadata.get("usermeta-submission"), false);
});

test("a single file cannot be declared a submission", async () => {
  const file = { ...folder(), isLeaf: () => true };
  await assert.rejects(setSubmissionDeclaration(file, true), /Only folders/);
  assert.equal(requests.length, 0);
});

// The folders above the selected one, as /a/tree/stats returns them.
function ancestors(flags) {
  const paths = ["quarantine/Accession 1", "quarantine/Accession 1/Letters"];
  replies[`POST ${ORIGIN}/a/tree/stats`] = json({
    // Not in path order: the outermost folder must win because of where it is.
    Nodes: paths
      .map((Path, i) => ({
        Path,
        Uuid: `uuid-${i}`,
        MetaStore: flags[i] === undefined ? {} : { "usermeta-submission": flags[i] },
      }))
      .filter((_, i) => flags[i] !== "absent")
      .reverse(),
  });
}

test("the outermost declared folder controls what moves", async () => {
  ancestors(["true", "true"]);
  const context = await resolveSubmissionContext(folder());
  assert.equal(context.resolved, true);
  assert.equal(context.effectiveSubmission.path, "quarantine/Accession 1");
  assert.equal(context.declaration.currentlyEffective, false);
  assert.equal(context.declaration.controllingAncestor.name, "Accession 1");
});

test("a declaration takes effect when no folder above it has one", async () => {
  ancestors(["false", "true"]);
  const context = await resolveSubmissionContext(folder());
  assert.equal(context.effectiveSubmission.path, "quarantine/Accession 1/Letters");
  assert.equal(context.declaration.currentlyEffective, true);
});

test("no answer is given when a parent folder is missing or its value is unreadable", async () => {
  ancestors(["absent", "true"]);
  let context = await resolveSubmissionContext(folder());
  assert.equal(context.resolved, false);
  assert.deepEqual(context.missingPaths, ["quarantine/Accession 1"]);

  ancestors(['"maybe"', "true"]);
  context = await resolveSubmissionContext(folder());
  assert.equal(context.resolved, false);
  assert.deepEqual(context.malformedPaths, ["quarantine/Accession 1"]);
});
