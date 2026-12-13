"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { boot, persisted, badges, content, popup } = require("./qa-v8-worker.cjs");

const learningUrl = "https://jjfz.buct.edu.cn/jjfz/play?v_id=9&r_id=11&r=video&stg=1";
const alarmName = "buct-tab-health";
const drain = () => new Promise(setImmediate);

async function running(options = {}) {
  for (const key of Object.keys(persisted)) delete persisted[key];
  badges.clear();
  let tab = { id: 8, url: learningUrl, status: "complete" };
  let otherActive;
  const probes = [];
  const injection = [];
  const alarms = new Map();
  const worker = boot({ alarms, tabs: {
    get: async () => ({ ...tab }),
    query: async () => [{ ...(otherActive ?? tab) }],
    async sendMessage(id, request, target) {
      probes.push(structuredClone({ id, request, target }));
      if (options.message) return options.message();
      throw new Error("Could not establish connection. Receiving end does not exist.");
    }
  }, scripting: {
    async executeScript(args) {
      injection.push(args);
      if (options.inject) return options.inject();
      throw new Error("Cannot access contents of the page. Extension manifest must request permission.");
    }
  } });
  await worker.request({ type: "start", state: { mode: "running", phase: { kind: "playing", episode: "11" }, error: "" } },
    content("A", 8, learningUrl));
  return { worker, alarms, probes, injection, setTab(next) { tab = { id: 8, ...next }; },
    setActive(active) { otherActive = active; },
    complete(id = 8) { worker.onUpdated(id, { status: "complete" }, { ...tab }); } };
}

test("worker persists rest on a verified center return, rejects stale navigation, and supports one explicit skip", async () => {
  const { worker } = await running();
  assert.deepEqual(structuredClone((await worker.request({ type: "preferences" }, popup)).rest), { enabled: false, every: 3 });
  assert.ok((await worker.request({ type: "setRestPreference", enabled: true, every: 0 }, popup)).error);
  assert.deepEqual(structuredClone((await worker.request({ type: "setRestPreference", enabled: true, every: 1 }, popup)).rest),
    { enabled: true, every: 1 });
  const center = "https://jjfz.buct.edu.cn/jjfz/lesson?stg=1";
  const page = content("center", 8, center);
  persisted.buctSession = { tabId: 8, documentId: "center", mode: "running", revision: 4, phase: { kind: "centerVerify" },
    center: { stage: "1", target: { lesson: "5" } } };
  const verified = { type: "save", revision: 4, state: { mode: "running", phase: { kind: "centerReady", verified: true, hasNext: true } } };
  const before = Date.now();
  const { state } = await worker.request(verified, page);
  assert.ok(state.restUntil >= before + 60_000 && state.restUntil <= Date.now() + 180_000);
  const restarted = boot();
  const afterRefresh = content("refreshed", 8, center);
  assert.equal((await restarted.request({ type: "attach" }, afterRefresh)).state.restUntil, state.restUntil);
  const tooEarly = { ...verified, revision: state.revision };
  assert.match((await restarted.request(tooEarly, afterRefresh)).error, /正在课间休息/);
  assert.ok((await restarted.request({ type: "skipRest", revision: state.revision }, page)).error);
  const skipped = (await restarted.request({ type: "skipRest", revision: state.revision }, afterRefresh)).state;
  assert.equal(skipped.restUntil, null);
  assert.equal(skipped.mode, "running");
  assert.equal(skipped.coursesSinceRest, 0);
  assert.match(persisted.buctJournal.at(-1).event, /用户跳过/);
});

test("standalone catalog counts a verified return once and an exhausted list creates no rest", async () => {
  const { worker } = await running();
  await worker.request({ type: "setRestPreference", enabled: true, every: 2 }, popup);
  const route = "https://jjfz.buct.edu.cn/jjfz/lesson/video?lesson_id=5&stg=1";
  const page = content("directory", 8, route);
  persisted.buctSession = { tabId: 8, documentId: "directory", mode: "running", phase: { kind: "catalogReturn" }, revision: 4,
    catalog: { key: "5/1/", page: 1, done: ["9/video/1"], target: { course: "9/video/1" } } };
  const next = { type: "save", state: { mode: "running", phase: { kind: "catalogReady", hasNext: true } } };
  const once = (await worker.request({ ...next, revision: 4 }, page)).state;
  assert.equal(once.coursesSinceRest, 1);
  assert.equal(once.restUntil, null);
  const duplicate = (await worker.request({ ...next, revision: once.revision }, page)).state;
  assert.equal(duplicate.coursesSinceRest, 1);
  persisted.buctSession = { ...duplicate, phase: { kind: "catalogReturn" },
    catalog: { ...duplicate.catalog, done: ["9/video/1", "10/video/1"], target: { course: "10/video/1" } } };
  const last = (await worker.request({ type: "save", revision: duplicate.revision,
    state: { mode: "running", phase: { kind: "catalogReady", hasNext: false } } }, page)).state;
  assert.equal(last.coursesSinceRest, 2);
  assert.equal(last.restUntil, null);
});

test("only the popup can request a diagnostic package and private stored preferences stay local", async () => {
  const { worker } = await running();
  persisted.buctWebhookUrl = "https://webhook.example/private-path";
  persisted.buctJournal = [{ event: "失败", detail: "Cookie: PRIVATE_VALUE", course: "PRIVATE_STUDENT_NAME" }];
  assert.equal(await worker.request({ type: "diagnosticsPackage" }, content("A")), null);
  const { bundle } = await worker.request({ type: "diagnosticsPackage" }, popup);
  assert.equal(bundle.browser, "Chrome/144");
  assert.equal(bundle.logs[0].event, "失败");
  assert.doesNotMatch(JSON.stringify(bundle), /webhook\.example|private-path|PRIVATE_|TEST_OS_INFO/);
});

test("simultaneous starts in two tabs choose one owner until it stops, including across a worker wake", async () => {
  const { worker } = await running();
  const play = content("A", 8, learningUrl);
  const directory = content("B", 18, "https://jjfz.buct.edu.cn/jjfz/lesson/video?lesson_id=5&stg=1");
  const stop = { mode: "stopped", phase: null, error: "" };
  assert.equal((await worker.request({ type: "save", revision: 1, state: stop }, play)).state.mode, "stopped");

  const start = { type: "start", state: { mode: "running", phase: null, error: "" } };
  const tabs = [play, directory];
  const results = await Promise.all(tabs.map((sender) => worker.request(start, sender)));
  assert.equal(results.filter(({ state }) => state?.mode === "running").length, 1);
  const ownerIndex = results.findIndex(({ state }) => state?.mode === "running");
  const owner = tabs[ownerIndex];
  const other = tabs[1 - ownerIndex];
  const revision = results[ownerIndex].state.revision;
  assert.match(results[1 - ownerIndex].error, /另一课程标签页/);
  assert.equal(persisted.buctSession.tabId, owner.tab.id);
  assert.equal(badges.get(owner.tab.id), "▶");

  const restarted = boot();
  assert.equal((await restarted.request({ type: "attach" }, other)).state, null);
  assert.match((await restarted.request(start, other)).error, /另一课程标签页/);
  assert.match((await restarted.request({ type: "save", revision, state: stop }, other)).error, /已变化/);
  assert.equal((await restarted.request({ type: "save", revision, state: stop }, owner)).state.mode, "stopped");
  const takeover = await restarted.request(start, other);
  assert.equal(takeover.state.tabId, other.tab.id);
  assert.equal(takeover.state.mode, "running");
  assert.match((await restarted.request({ type: "save", revision: takeover.state.revision, state: stop }, owner)).error, /已变化/);
  assert.equal(persisted.buctSession.tabId, other.tab.id);
});

test("the alarm polls the bound learning tab once per minute and never needs tabs permission", async () => {
  const site = await running({ message: () => ({ learningPage: true }) });
  assert.deepEqual(site.alarms.get(alarmName), { periodInMinutes: 1 });
  site.worker.onAlarm("some-other-alarm");
  await drain();
  assert.equal(site.probes.length, 0);
  site.worker.onAlarm(alarmName);
  await drain();
  assert.deepEqual(site.probes, [{ id: 8, request: { type: "healthCheck" }, target: { frameId: 0 } }]);
  assert.equal(persisted.buctSession.mode, "running");
  const manifest = require("../outputs/BUCT-Course-Player/manifest.json");
  assert.ok(manifest.permissions.includes("alarms"));
  assert.ok(!manifest.permissions.includes("tabs"));
});

test("a known login URL blocks only after loading completes, preserving the resume phase", async () => {
  const site = await running();
  const login = "https://jjfz.buct.edu.cn/jjfz/login";
  site.setTab({ url: login, status: "loading" });
  site.worker.onUpdated(8, { url: login, status: "loading" }, { status: "loading" });
  await drain();
  assert.equal(persisted.buctSession.mode, "running");
  site.setTab({ url: login, status: "complete" });
  site.complete(37);
  await drain();
  assert.equal(persisted.buctSession.mode, "running");
  site.complete();
  await drain();
  const session = persisted.buctSession;
  assert.equal(session.mode, "blocked");
  assert.equal(session.phase.episode, "11");
  assert.equal(session.documentId, null);
  assert.equal(badges.get(8), "!");
  assert.ok(!site.alarms.has(alarmName));
  assert.equal(site.injection.length, 0);
  const popupState = await site.worker.request({ type: "inspect" }, popup);
  assert.equal(popupState.status.disconnected, true);
  assert.match(popupState.status.error, /登录已过期或已离开学习页面/);
  site.setTab({ url: learningUrl, status: "complete" });
  assert.equal((await site.worker.request({ type: "attach" }, content("B", 8, learningUrl))).state.mode, "blocked");
});

test("an unreadable URL is blocked after a completed navigation and two independent negative signals", async () => {
  const site = await running();
  site.setTab({ status: "complete" });
  site.complete();
  await drain();
  assert.equal(persisted.buctSession.mode, "blocked");
  assert.equal(site.probes.length, 1);
  assert.equal(site.injection.length, 1);
  assert.deepEqual(Object.keys(site.injection[0]).sort(), ["args", "func", "target"]);
  assert.equal(persisted.buctJournal.at(-1).event, "课程页面已断开");
  site.complete();
  await drain();
  assert.equal(persisted.buctJournal.length, 1);
});

test("missing URL with a valid script or authorized learning page remains connected", async () => {
  for (const options of [{ message: () => ({ learningPage: true }) }, { inject: () => [{ result: learningUrl }] }]) {
    const site = await running(options);
    site.setTab({ status: "complete" });
    site.complete();
    await drain();
    assert.equal(persisted.buctSession.mode, "running");
  }
});

test("loading, a discarded tab, and transient communication or frame errors are inconclusive", async () => {
  for (const options of [
    { message: () => { throw new Error("The message port closed before a response was received."); } },
    { inject: () => { throw new Error("Frame with ID 0 was removed."); } }
  ]) {
    const site = await running(options);
    site.setTab({ status: "complete" });
    site.complete();
    await drain();
    assert.equal(persisted.buctSession.mode, "running");
  }
  const site = await running();
  for (const state of [{ status: "loading" }, { status: "complete", discarded: true },
    { status: "complete", pendingUrl: learningUrl }]) {
    site.setTab(state);
    site.complete();
    await drain();
    assert.equal(persisted.buctSession.mode, "running");
  }
  assert.equal(site.probes.length, 0);
});

test("a slow negative probe cannot block a newer learning document or a paused task", async () => {
  for (const changed of ["document", "pause"]) {
    let reply;
    const site = await running({ message: () => new Promise((resolve) => { reply = resolve; }) });
    site.setTab({ status: "complete" });
    site.complete();
    await drain();
    if (changed === "document") {
      site.setTab({ url: learningUrl, status: "complete" });
      await site.worker.request({ type: "attach" }, content("B", 8, learningUrl));
    } else {
      await site.worker.request({ type: "save", revision: 1,
        state: { mode: "paused", phase: { kind: "playing", episode: "11" }, error: "" } }, content("A", 8, learningUrl));
    }
    reply({ learningPage: false });
    await drain();
    assert.equal(persisted.buctSession.mode, changed === "document" ? "running" : "paused");
  }
});

test("a reawakened worker recreates a missing alarm for a persisted running session", async () => {
  await running();
  const worker = boot();
  await drain();
  assert.deepEqual(worker.alarms.get(alarmName), { periodInMinutes: 1 });
});

test("background hidden reminder is visible from another tab and clears when the learning tab returns", async () => {
  const site = await running();
  site.setActive({ id: 42 });
  await site.worker.request({ type: "visibility", hidden: true }, content("A", 8, learningUrl));
  const since = persisted.buctSession.hiddenSince;
  assert.ok(Number.isFinite(since));
  await site.worker.request({ type: "visibility", hidden: true }, content("A", 8, learningUrl));
  assert.equal(persisted.buctSession.hiddenSince, since);
  assert.equal((await site.worker.request({ type: "inspect" }, popup)).status, undefined);
  persisted.buctSession.hiddenSince -= 120_000;
  const reminder = (await site.worker.request({ type: "inspect" }, popup)).status;
  assert.equal(reminder.hiddenWarning, true);
  assert.equal(reminder.remoteTask, true);
  assert.match(reminder.detail, /拖出为独立窗口/);
  await site.worker.request({ type: "visibility", hidden: false }, content("A", 8, learningUrl));
  assert.equal(persisted.buctSession.hiddenSince, null);
  assert.equal((await site.worker.request({ type: "inspect" }, popup)).status, undefined);
});

test("muted playback is default-on and a user setting survives a worker restart", async () => {
  const site = await running();
  assert.equal((await site.worker.request({ type: "preferences" }, popup)).mutedPlayback, true);
  assert.equal(persisted.buctMutedAutoplayRetry, true);
  assert.equal((await site.worker.request({ type: "setMutedPlayback", enabled: false }, popup)).mutedPlayback, false);
  const reloaded = boot();
  assert.equal((await reloaded.request({ type: "preferences" }, popup)).mutedPlayback, false);
});

test("a page skip report is idempotent and survives scope transitions", async () => {
  const site = await running();
  const hub = "https://jjfz.buct.edu.cn/jjfz/lesson?stg=1";
  const hubDocument = content("hub", 8, hub);
  const { state } = await site.worker.request({ type: "start",
    state: { mode: "running", phase: { kind: "centerReady" }, error: "" } }, hubDocument);
  const report = { type: "skipped", count: 2, revision: state.revision };
  await site.worker.request(report, hubDocument);
  await site.worker.request(report, hubDocument);
  assert.equal(persisted.buctSession.skippedPages["center:1"], 2);
  assert.equal(persisted.buctJournal.filter(({ event }) => event === "更新跳过项").length, 1);
  const href = "https://jjfz.buct.edu.cn/jjfz/lesson/video?lesson_id=9&stg=1";
  await site.worker.request({ type: "save", revision: state.revision, state: { mode: "running",
    phase: { kind: "centerOpen", href, required: 1, name: "课程" }, error: "" } }, hubDocument);
  assert.equal(persisted.buctSession.skippedPages["center:1"], 2);
});
