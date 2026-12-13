"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const { boot, persisted, content, popup } = require("./qa-v8-worker.cjs");

const root = "outputs/BUCT-Course-Player/core/";
const learningUrl = "https://classroom.example.org/video";
const buctPlayer = "https://jjfz.buct.edu.cn/jjfz/play?v_id=9&r_id=11&r=video&stg=1";
const buctCenter = "https://jjfz.buct.edu.cn/jjfz/lesson?stg=1";
const drain = () => new Promise(setImmediate);

function clearStorage() {
  for (const key of Object.keys(persisted)) delete persisted[key];
}

function sampleAdapter() {
  return {
    id: "sample",
    origin: new URL(learningUrl).origin,
    title: "Sample",
    healthAlarm: "sample-health",
    storage: { session: "buctSession", draft: "sampleDraft", journal: "sampleJournal",
      mute: "sampleMute", rest: "sampleRest", webhook: "sampleWebhook" },
    readRoute: (address) => address === learningUrl ? { page: address } : null,
    supportsMute: (route) => Boolean(route),
    supportsBreakSkip: () => false,
    getDraft: () => undefined,
    resetSkips: () => false,
    clearDraft: () => false,
    unsupportedRoute: "Unsupported",
    openLearningPage: "Open the example learning page",
    navigation: {
      ownsScope: (state, route) => state.page === route.page,
      scopeForUpdate: (_, route) => ({ page: route.page, tabId: 72, documentId: "wrong", adapterId: "wrong" }),
      completedCourse: () => null,
      pageKey: () => null,
      createDraft: () => null
    }
  };
}

test("core scripts can load without any adapter, DOM or Chrome and sample a standard media clock", () => {
  const context = vm.createContext({});
  for (const file of fs.readdirSync(root)) {
    vm.runInContext(fs.readFileSync(root + file, "utf8"), context, { filename: file });
  }
  assert.equal(Object.keys(context).some((key) => /buct/i.test(key)), false);
  const sample = context.courseFlowSampleProgress;
  const video = { readyState: 4, playbackRate: 1, currentTime: 1 };
  let result = sample(null, video, 1000);
  result = sample(result, { ...video, currentTime: 1.25 }, 1250);
  assert.equal(context.courseFlowMedia.confirmed(result), false);
  result = sample(result, { ...video, currentTime: 1.5 }, 1500);
  assert.equal(context.courseFlowMedia.confirmed(result), true);
  const diagnostics = context.courseFlowDiagnostics.create();
  const snapshot = diagnostics.snapshot({ pathname: "/jjfz/lesson", title: "PRIVATE_NAME",
    media: video }, [{ mode: "running", phase: "centerVerify" }]);
  assert.equal(snapshot.pathname, null);
  assert.equal(snapshot.trace[0].phase, null);
  assert.equal(snapshot.media.currentTime, 1);
  assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE_NAME|jjfz/);
});

test("a neutral worker handles a non-BUCT route and rejects unsupported or stale documents", async () => {
  clearStorage();
  const adapter = sampleAdapter();
  const worker = boot({ adapter });
  const start = { type: "start", state: { mode: "running", phase: { kind: "ready" }, error: "" } };
  assert.match((await worker.request(start, content("site", 8, buctPlayer))).error, /Unsupported/);
  const site = content("site", 8, learningUrl);
  const first = await worker.request(start, site);
  assert.equal(first.state.adapterId, "sample");
  assert.equal(first.state.tabId, 8);
  assert.equal(first.state.documentId, "site");
  assert.equal(first.state.page, learningUrl);
  const refreshed = content("refreshed", 8, learningUrl);
  const reopened = boot({ adapter });
  assert.equal((await reopened.request({ type: "attach" }, refreshed)).state.documentId, "refreshed");
  const pause = { type: "save", revision: first.state.revision, state: { mode: "paused", phase: null, error: "" } };
  assert.match((await reopened.request(pause, site)).error, /已变化/);
  assert.equal((await reopened.request(pause, refreshed)).state.mode, "paused");
});

test("an adapter cannot attach to, mutate or replace another adapter's active session", async () => {
  for (const adapterId of ["buct", undefined]) {
    clearStorage();
    const previous = { tabId: 8, documentId: "site", mode: "running", revision: 4, page: learningUrl,
      ...(adapterId ? { adapterId } : {}) };
    persisted.buctSession = structuredClone(previous);
    const worker = boot({ adapter: sampleAdapter() });
    const site = content("site", 8, learningUrl);
    assert.equal((await worker.request({ type: "attach" }, site)).state, null);
    const state = { mode: "running", phase: null, error: "" };
    assert.ok((await worker.request({ type: "start", state }, site)).error);
    assert.ok((await worker.request({ type: "save", revision: 4, state }, site)).error);
    assert.ok((await worker.request({ type: "record", revision: 4, entry: { event: "foreign" } }, site)).error);
    worker.onStartup();
    worker.onRemoved(8);
    await drain();
    assert.deepEqual(persisted.buctSession, previous);
    assert.equal(persisted.sampleJournal, undefined);
  }
});

test("the BUCT worker reads v9 settings, recent journal and a lesson draft at their original keys", async () => {
  clearStorage();
  const legacyDraft = { version: 1, stage: "1", lesson: "8", phase: "centerVerify", name: "示例课程" };
  const legacySession = { tabId: 8, documentId: "old", mode: "paused", revision: 5, course: "9/video/1",
    phase: { kind: "playing", episode: "11" } };
  Object.assign(persisted, {
    buctSession: legacySession,
    buctV8CenterDraft: legacyDraft,
    buctJournal: [{ event: "已有日志" }],
    buctMutedAutoplayRetry: false,
    buctCourseRest: { enabled: true, every: 7 },
    buctWebhookUrl: "https://example.org/webhook"
  });
  const worker = boot();
  const preferences = await worker.request({ type: "preferences" }, popup);
  assert.deepEqual(structuredClone(preferences), {
    mutedPlayback: false, rest: { enabled: true, every: 7 }, webhookUrl: "https://example.org/webhook"
  });
  const draft = await worker.request({ type: "attach" }, content("center", 9, buctCenter));
  assert.deepEqual(draft.draft, legacyDraft);
  assert.equal((await worker.request({ type: "attach" }, content("other", 9, buctCenter.replace("=1", "=2")))).draft, undefined);
  const attached = await worker.request({ type: "attach" }, content("new", 8, buctPlayer));
  assert.equal(attached.mutedPlayback, false);
  assert.equal(attached.state.mode, "paused");
  assert.equal(attached.state.revision, 5);
  assert.equal(attached.state.documentId, "new");
  assert.deepEqual(attached.state.phase, legacySession.phase);
  const resumed = await worker.request({ type: "save", state: { mode: "running", phase: { kind: "ready" } },
    revision: 5 }, content("new", 8, buctPlayer));
  assert.equal(resumed.state.adapterId, "buct");
  assert.equal(resumed.state.revision, 6);
  assert.deepEqual(persisted.buctV8CenterDraft, legacyDraft);
  assert.equal((await worker.request({ type: "journal" }, popup)).journal[0].event, "已有日志");
});
