import { test } from "node:test";
import assert from "node:assert/strict";

// The panel's spinner extends HTMLElement as it loads
globalThis.HTMLElement ??= class {};
await import("./formats-panel.js");

const point = (day, value) => ({ snapshot_at: `2026-03-0${day}T00:00:00+00:00`, value });

// Alphabetical, as the service sends them. One name is as older service versions send it.
const SERIES = [
  { mime_or_ext: "application/a", points: [point(1, 1), point(2, 1)] },
  { mime_or_ext: "application/deleted", points: [point(1, 9000)] },
  { mime_or_ext: "application/was-big", points: [point(1, 8000), point(2, 2)] },
  { mime_or_ext: "b'application/pdf'", points: [point(1, 10), point(2, 500)] },
  { mime_or_ext: "ext:tie-1", points: [point(2, 40)] },
  { mime_or_ext: "ext:tie-2", points: [point(2, 40)] },
  { mime_or_ext: "image/png", points: [point(1, 70), point(2, 70)] },
  { mime_or_ext: "video/mp4", points: [point(1, 600), point(2, 600)] },
];

async function loadedPanel(t, series) {
  const names = ["window", "sessionStorage", "fetch"];
  const original = names.map((name) => [name, globalThis[name]]);
  t.after(() => Object.assign(globalThis, Object.fromEntries(original)));
  globalThis.window = { CURATE_API_TOKEN: "token" };
  globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.fetch = async () => Response.json({ series });
  const panel = new (customElements.get("formats-panel"))();
  panel.formatReportingUrl = "https://curate.example/api/dashboard/format";
  await panel._loadTimeseries();
  return panel;
}

const lines = (panel) => panel._tsData.datasets.map((d) => d.label);

test("Top 5 draws the five biggest formats in the newest snapshot, biggest first", async (t) => {
  const panel = await loadedPanel(t, SERIES);
  const biggest = ["video/mp4", "b'application/pdf'", "image/png", "ext:tie-1", "ext:tie-2"];
  assert.deepEqual(lines(panel), biggest);
});

test("All still draws every format, including one that is no longer held", async (t) => {
  const panel = await loadedPanel(t, SERIES);
  panel._tsTopN = 9999;
  panel._rebuildTsData();
  assert.equal(lines(panel).length, SERIES.length);
  assert.equal(lines(panel).at(-1), "application/deleted");
});

test("the format filter searches every format, not only the biggest", async (t) => {
  const panel = await loadedPanel(t, SERIES);
  panel._tsFilter = "was-big";
  panel._rebuildTsData();
  assert.deepEqual(lines(panel), ["application/was-big"]);
});

test("no history draws no chart", async (t) => {
  const panel = await loadedPanel(t, []);
  assert.equal(panel._tsData, null);
});
