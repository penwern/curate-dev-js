import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

// The signed-in user's token opens everything that user can open. Each service client below is
// called once, and the request that carries the token must go to the address Curate runs on.
const ORIGIN = "https://curate.test";
globalThis.window = {
  origin: ORIGIN,
  location: { origin: ORIGIN, protocol: "https:", hostname: "curate.test", href: `${ORIGIN}/` },
};

const load = (path) => import(`../src/js/${path}`);
const { default: CurateApi } = await load("core/CurateFunctions/CurateApi.js");
const { default: PureApi } = await load("web-components/pure-integration-ui/api-service.js");
const { default: CalmApi } = await load("web-components/calm-integration-ui/api-service.js");
const { PreservationConfigAPI } = await load(
  "web-components/preservation-go-configs-menu/api-client.js",
);
const { AtomConfigAPI } = await load("web-components/atom-go-credentials-menu/api-client.js");
const { AtomSearchAPI } = await load("web-components/atom-search/api-client.js");
const aspace = await load("web-components/archivesspace-browser/api-client.js");
const dashboard = await load("web-components/dashboard/client.js");

let requests;

beforeEach(() => {
  requests = [];
  globalThis.PydioApi = { _PydioRestClient: { getOrUpdateJwt: async () => "session-token" } };
  globalThis.pydio = { user: { getPreference: () => "en-us" } };
  globalThis.Curate = { api: CurateApi };
  globalThis.sessionStorage = { getItem: () => null, setItem() {} };
  globalThis.fetch = async (url, { method = "GET", headers } = {}) => {
    const { origin, pathname } = new URL(url, ORIGIN);
    const token = new Headers(headers).get("authorization");
    requests.push(`${method} ${origin}${pathname} ${token}`);
    return Response.json({ host: "https://atom.test", results: [], total: 0 });
  };
});

const aspaceHost = `${ORIGIN}/api/archivesspace`;
const calls = {
  "Pure settings": [() => new PureApi().getWhitelist(), "GET /api/pure/metadata/whitelist"],
  "Pure harvest": [() => new PureApi().harvestByIds(["1"]), "POST /api/pure/harvest/uuids"],
  "CALM settings": [() => new CalmApi().getWhitelist(), "GET /api/calm/metadata/whitelist"],
  "CALM harvest": [() => new CalmApi().harvestByIds(["1"]), "POST /api/calm/harvest/ids"],
  "preservation configs": [
    () => new PreservationConfigAPI().getConfig(3),
    "GET /api/v1/preservation-configs/3",
  ],
  "AtoM settings": [() => new AtomConfigAPI().updateConfig({}), "PUT /api/v1/atom-configs"],
  "AtoM address": [() => new AtomSearchAPI().getAtomUrl(), "GET /api/v1/atom-configs"],
  "AtoM search": [
    () => new AtomSearchAPI().search([{ query: "a", field: "" }]),
    "GET /api/v1/atom/search",
  ],
  "ArchivesSpace search": [
    () => aspace.searchGlobal(aspaceHost, "2", "letters"),
    "GET /api/archivesspace/search",
  ],
  "ArchivesSpace folders": [
    () => aspace.createCurateFolders(aspaceHost, "", "quarantine", []),
    "POST /api/archivesspace/curate/folders",
  ],
  "dashboard data": [() => dashboard.getAuditLogs("x"), "POST /a/log/audit"],
  "dashboard restore": [() => dashboard.restoreNodes(["a"]), "POST /a/tree/restore"],
};

for (const [name, [call, expected]] of Object.entries(calls)) {
  test(`${name}: the token goes to Curate's own address and nowhere else`, async (t) => {
    t.mock.method(console, "info", () => {});
    await call();
    const [method, path] = expected.split(" ");
    assert.deepEqual(requests, [`${method} ${ORIGIN}${path} Bearer session-token`]);
  });
}

test("searching AtoM never sends the token to the AtoM site itself", async () => {
  const api = new AtomSearchAPI();
  assert.equal(await api.getAtomUrl(), "https://atom.test");
  await api.search([{ query: "a", field: "" }]);
  assert.equal(requests.length, 2);
  assert.ok(requests.every((r) => r.includes(` ${ORIGIN}/`)));
});
