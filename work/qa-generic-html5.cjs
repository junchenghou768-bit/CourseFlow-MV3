"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const { boot, persisted, content, popup } = require("./qa-v8-worker.cjs");

const root = "outputs/BUCT-Course-Player/";
const origin = "https://classroom.example.org";
const href = origin + "/video";
const pattern = origin + "/*";
const buct = "https://jjfz.buct.edu.cn";
const drain = () => new Promise(setImmediate);
const start = { type: "start", state: { mode: "running", phase: { kind: "ready" } } };

function workerFixture() {
  for (const key of Object.keys(persisted)) delete persisted[key];
  const granted = new Set();
  const injections = [];
  const removals = [];
  const deliveries = [];
  const notices = [];
  const requests = [];
  let removed;
  let tab = { id: 8, url: href, status: "complete" };
  let alive = false;
  let refusesDocument = false;
  const worker = boot({
    tabs: {
      query: async () => [tab], get: async () => tab,
      async sendMessage(tabId, message, options) {
        deliveries.push({ tabId, message, options });
        if (!alive) throw new Error("Receiving end does not exist");
        return message.type === "healthCheck" ? { learningPage: true } : { status: { ready: true } };
      }
    },
    permissions: {
      contains: async ({ origins }) => origins.every((item) => granted.has(item)),
      async remove({ origins }) {
        removals.push(...origins);
        for (const item of origins) granted.delete(item);
        removed?.({ origins });
      },
      onRemoved: { addListener(handler) { removed = handler; } }
    },
    scripting: {
      async executeScript(details) {
        injections.push(details);
        if (details.func) return [{ result: !refusesDocument, documentId: "secure-doc" }];
        alive = true;
        return [];
      }
    },
    notifications: { async create(id, options) { notices.push({ id, options }); } },
    fetch: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      return { ok: true };
    }
  });
  return { ...worker, granted, injections, removals, deliveries, notices, requests,
    popup(message) { return worker.request(message, popup); },
    go(url) { tab = { ...tab, url }; alive = false; },
    hideReceiver() { alive = false; },
    refuseDocument() { refusesDocument = true; },
    revoke() { granted.delete(pattern); removed({ origins: [pattern] }); },
    learning(enabled = true) { return worker.request({ type: "setLearningSite", tabId: 8, origin, enabled }, popup); }
  };
}

test("learning requires a separate opt-in, an exact host permission and the current tab", async () => {
  const site = workerFixture();
  assert.equal((await site.popup({ type: "inspect" })).learningSite.enabled, false);
  assert.match((await site.learning()).error, /授权|权限/);
  site.granted.add(pattern);
  await site.popup({ type: "setWebhook", url: origin + "/hooks" });
  assert.equal((await site.popup({ type: "inspect" })).learningSite.enabled, false);
  assert.equal(site.injections.length, 0);
  assert.ok((await site.request(start, content("unknown", 8, href))).error);
  assert.ok((await site.popup({ type: "setLearningSite", enabled: true, origin, tabId: 72 })).error);
  assert.equal((await site.learning()).enabled, true);
  assert.deepEqual(persisted.courseFlowLearningOrigins, [origin]);
  assert.equal((await site.popup({ type: "inspect" })).learningSite.enabled, true);
  assert.deepEqual(Array.from(site.injections[0].args), [href]);
  const injection = site.injections[1];
  assert.deepEqual(structuredClone(injection.target), { tabId: 8, documentIds: ["secure-doc"] });
  assert.ok(injection.files.includes("adapters/generic-html5/content.js"));
  assert.ok(injection.files.every((file) => !file.includes("adapters/buct/")));
  site.go(origin.replace(".org", ".org:8443") + "/video");
  assert.equal((await site.popup({ type: "inspect" })).learningSite.enabled, false);
});

test("the popup requests one optional origin before registering learning consent", async () => {
  const contexts = [];
  for (const granted of [true, false]) {
    const buttons = new Map();
    const nodes = new Map();
    const calls = [];
    const site = { tabId: 8, origin, permission: pattern, enabled: false };
    const context = vm.createContext({
      setTimeout: () => 1, clearTimeout() {},
      document: { getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, { dataset: {}, addEventListener(type, fn) { buttons.set(id + ":" + type, fn); } });
        return nodes.get(id);
      } },
      chrome: {
        permissions: { async request(permission) { calls.push(structuredClone(permission)); return granted; } },
        runtime: { getManifest: () => ({ version: "9.0.0" }), async sendMessage(message) {
          if (message.type === "inspect") return { learningSite: site };
          if (message.type === "preferences") return { mutedPlayback: true };
          calls.push(structuredClone(message));
          return { enabled: true };
        } }
      }
    });
    vm.runInContext(fs.readFileSync(root + "popup.js", "utf8"), context);
    await drain();
    assert.equal(nodes.get("learning-toggle").disabled, false);
    await buttons.get("learning-toggle:click")();
    contexts.push(calls);
  }
  assert.deepEqual(contexts, [
    [{ origins: [pattern] }, { type: "setLearningSite", origin, tabId: 8, enabled: true }],
    [{ origins: [pattern] }]
  ]);
});

test("BUCT owns all of its host and a changed document never receives the generic scripts", async () => {
  const site = workerFixture();
  site.granted.add(pattern);
  await site.learning();
  site.refuseDocument();
  assert.match((await site.popup({ type: "inspect" })).error, /页面已切换/);
  assert.equal(site.injections.some(({ files }) => files), false);
  site.go(buct + "/user");
  assert.equal((await site.popup({ type: "inspect" })).learningSite, undefined);
  assert.ok((await site.popup({ type: "setLearningSite", origin: buct, enabled: true, tabId: 8 })).error);
  site.go(buct + "/jjfz/lesson?stg=1");
  await site.popup({ type: "inspect" });
  assert.ok(site.injections.at(-1).files.includes("adapters/buct/center.js"));
  assert.ok(site.injections.at(-1).files.every((file) => !file.includes("adapters/generic-html5/")));
});

test("disabling either capability on a shared host preserves the other capability", async () => {
  const site = workerFixture();
  site.granted.add(pattern);
  await site.learning();
  await site.popup({ type: "setWebhook", url: origin + "/hooks" });
  await site.learning(false);
  assert.equal(persisted.buctWebhookUrl, origin + "/hooks");
  assert.deepEqual(site.removals, []);
  await site.learning();
  await site.popup({ type: "setWebhook", url: "" });
  assert.deepEqual(persisted.courseFlowLearningOrigins, [origin]);
  assert.deepEqual(site.removals, []);
  await site.learning(false);
  assert.deepEqual(site.removals, [pattern]);
});

test("browser permission revocation clears learning consent without silently re-enabling Webhook", async () => {
  const site = workerFixture();
  site.granted.add(pattern);
  await site.learning();
  await site.popup({ type: "setWebhook", url: origin + "/hooks" });
  site.revoke();
  await drain();
  assert.deepEqual(persisted.courseFlowLearningOrigins, []);
  assert.equal(persisted.courseFlowWebhookRevoked, true);
  site.granted.add(pattern);
  await site.learning();
  const sender = content("doc", 8, href);
  const { state } = await site.request(start, sender);
  await site.request({ type: "save", revision: state.revision, state: { mode: "finished" } }, sender);
  await drain();
  assert.equal(site.requests.length, 0);
});

test("completed generic video notifies desktop and Webhook once, without leaking a media URL", async () => {
  const site = workerFixture();
  site.granted.add(pattern);
  await site.learning();
  await site.popup({ type: "setWebhook", url: origin + "/hooks" });
  const sender = content("doc", 8, href + "?private=example");
  const { state } = await site.request(start, sender);
  assert.equal(state.adapterId, "generic-html5");
  const finish = { type: "save", revision: state.revision, state: { mode: "finished" } };
  const completed = await site.request(finish, sender);
  await site.request({ ...finish, revision: completed.state.revision }, sender);
  await drain();
  assert.equal(site.notices.length, 1);
  assert.match(site.notices[0].options.message, /HTML5 视频已自然播完/);
  assert.equal(site.requests.length, 1);
  assert.equal(site.requests[0].body.event, "videoFinished");
  assert.doesNotMatch(JSON.stringify(site.requests[0].body), /private|classroom/);
});

test("generic reload bootstraps only the tracked generic document", async () => {
  const site = workerFixture();
  site.granted.add(pattern);
  await site.learning();
  const sender = content("old", 8, href);
  const { state } = await site.request(start, sender);
  await site.request({ type: "save", revision: state.revision,
    state: { mode: "running", phase: { kind: "watchdog", step: "reload" } } }, sender);
  site.hideReceiver();
  site.onUpdated(8, { status: "complete" }, { status: "complete" });
  await drain();
  assert.ok(site.injections.at(-1).files.includes("adapters/generic-html5/content.js"));
  const next = await site.request({ type: "attach" }, content("new", 8, href));
  assert.equal(next.state.phase.step, "reload");
  assert.equal(next.state.documentId, "new");
  site.go(origin + "/elsewhere");
  site.onUpdated(8, { status: "complete" }, { status: "complete" });
  await drain();
  assert.equal(persisted.buctSession.mode, "blocked");
  assert.equal((await site.popup({ type: "inspect" })).status.canStop, true);
  assert.equal((await site.popup({ type: "command", action: "stop" })).status.mode, "stopped");
});

function mediaFixture({ count = 1, paused = true, initial, source = "https://media.example.org/fixture.mp4", lockPlay = false } = {}) {
  let clock = 1000;
  let state = initial;
  let receive;
  let observer;
  let reloads = 0;
  let plays = 0;
  let pauses = 0;
  let dialog = false;
  const muteAtPlay = [];
  const journal = [];
  const timers = new Map();
  let timerId = 0;
  const hooks = new Map();
  const document = {
    documentElement: {}, hidden: false,
    defaultView: { getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }) },
    addEventListener(name, fn) { hooks.set(name, fn); },
    querySelectorAll(selector) { return selector === "video" ? videos : dialog ? [videos[0]] : []; },
    elementFromPoint: () => videos[0]
  };
  const videos = Array.from({ length: count }, () => {
    const handlers = new Map();
    return {
      isConnected: true, currentSrc: source, currentTime: 0, duration: 100, networkState: 1, readyState: 4, playbackRate: 1,
      muted: false, paused, seeking: false, ended: false, ownerDocument: document,
      closest: () => null, querySelectorAll: () => [], getClientRects: () => [{}],
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 20, height: 10 }),
      contains(node) { return node === this; },
      addEventListener(name, fn) { handlers.set(name, fn); },
      removeEventListener(name) { handlers.delete(name); },
      emit(type, isTrusted = true) { handlers.get(type)?.({ target: this, type, isTrusted }); },
      play() {
        plays++;
        muteAtPlay.push(this.muted);
        if (lockPlay) return Promise.reject(Object.assign(new Error("refused"), { name: "NotAllowedError" }));
        this.paused = false;
        this.emit("playing");
        return Promise.resolve();
      },
      pause() { pauses++; this.paused = true; this.emit("pause"); }
    };
  });
  const context = vm.createContext({
    console, URL, AbortController, document,
    Date: { now: () => clock }, performance: { now: () => clock },
    setTimeout(fn, delay) { const id = ++timerId; timers.set(id, { when: clock + delay, fn }); return id; },
    clearTimeout(id) { timers.delete(id); },
    MutationObserver: class { constructor(fn) { observer = fn; } observe() {} },
    window: { addEventListener(name, fn) { hooks.set(name, fn); } },
    location: { href, reload() { reloads++; hooks.get("pagehide")(); } },
    chrome: { runtime: { id: "test", onMessage: { addListener(fn) { receive = fn; } }, async sendMessage(message) {
      if (message.type === "attach") return { state, mutedPlayback: true };
      if (message.type === "authorizeMedia") return { allowed: state?.mode === "running" && state.revision === message.revision };
      if (message.entry) journal.push(structuredClone(message.entry));
      if (message.state) state = { ...message.state, revision: (state?.revision ?? 0) + 1 };
      return { state };
    } } }
  });
  for (const file of ["core/interaction.js", "core/task-state.js", "core/media.js", "core/progress.js", "core/watchdog.js",
    "adapters/generic-html5/player.js"]) {
    vm.runInContext(fs.readFileSync(root + file, "utf8"), context);
  }
  const actions = context.courseFlowInteraction;
  context.courseFlowInteraction = { ...actions, actionDelay: () => actions.actionDelay(() => Promise.resolve(true)) };
  vm.runInContext(fs.readFileSync(root + "adapters/generic-html5/content.js", "utf8"), context);
  async function tick(ms) {
    const end = clock + ms;
    await drain();
    for (let step = 0; step < 2000; step++) {
      const [id, next] = [...timers].sort((first, second) => first[1].when - second[1].when)[0] ?? [];
      if (!next || next.when > end) { clock = end; await drain(); return; }
      timers.delete(id);
      clock = next.when;
      next.fn();
      await drain();
    }
    throw new Error("Unexpected timer loop");
  }
  return {
    videos, muteAtPlay, journal, tick, state: () => state, plays: () => plays, pauses: () => pauses, reloads: () => reloads,
    command: (action) => new Promise((resolve) => receive({ type: "command", action }, { id: "test" }, resolve)),
    dialog() { dialog = true; observer(); },
    async progress(video = videos[0]) {
      for (let i = 0; i < 4; i++) { video.currentTime += 0.25; video.emit("timeupdate"); await tick(250); }
    }
  };
}

test("HTML5 startup is muted, verifies real progress and respects an explicit pause", async () => {
  const site = mediaFixture();
  await site.tick(0);
  await site.command("start");
  await site.tick(250);
  assert.deepEqual(site.muteAtPlay, [true]);
  assert.equal(site.state().phase.kind, "ready");
  await site.progress();
  assert.equal(site.state().phase.kind, "playing");
  await site.command("pause");
  await site.tick(90_000);
  assert.equal(site.state().mode, "paused");
  assert.equal(site.pauses(), 1);
  assert.equal(site.plays(), 1);
  assert.equal(site.reloads(), 0);
});

test("no video, multiple visible videos and a modal each block without calling media APIs", async () => {
  for (const [count, expected] of [[0, /没有找到/], [2, /多个可见/], [1, /本人处理/]]) {
    const site = mediaFixture({ count });
    await site.tick(0);
    if (count === 1) site.dialog();
    await site.command("start");
    await site.tick(300);
    assert.equal(site.state().mode, "blocked");
    assert.match(site.state().error, expected);
    assert.equal(site.plays(), 0);
    assert.equal(site.pauses(), 0);
    assert.ok(site.videos.every((video) => !video.muted));
  }
});

test("a verified video must stall for 60 seconds before recovery and reloads at most once", async () => {
  const site = mediaFixture();
  await site.tick(0);
  await site.command("start");
  await site.tick(250);
  await site.progress();
  await site.tick(16_000);
  site.videos[0].readyState = 2;
  site.videos[0].emit("waiting");
  await site.tick(59_999);
  assert.equal(site.state().phase.kind, "playing");
  await site.tick(1000);
  assert.equal(site.state().phase.step, "restart");
  assert.equal(site.reloads(), 0);
  await site.tick(18_000);
  assert.equal(site.reloads(), 1);
  assert.equal(site.state().phase.step, "reload");
  const refreshed = mediaFixture({ initial: site.state() });
  await refreshed.tick(50_000);
  assert.equal(refreshed.state().mode, "blocked");
  assert.equal(refreshed.reloads(), 0);
});

test("reload recovery resumes the same source at its native position and rejects a different source", async () => {
  const phase = { kind: "watchdog", step: "reload", source: "https://media.example.org/fixture.mp4" };
  const initial = { mode: "running", phase, revision: 5 };
  const refreshed = mediaFixture({ initial });
  refreshed.videos[0].currentTime = 32;
  await refreshed.tick(250);
  assert.deepEqual(refreshed.muteAtPlay, [true]);
  assert.equal(refreshed.videos[0].currentTime, 32);
  await refreshed.progress();
  assert.equal(refreshed.state().phase.kind, "playing");
  assert.equal(refreshed.reloads(), 0);
  const other = mediaFixture({ initial, source: "https://media.example.org/different.mp4" });
  await other.tick(300);
  assert.equal(other.state().mode, "blocked");
  assert.equal(other.plays(), 0);
});

test("an already-ended or synthetic ended event cannot mark an HTML5 video complete", async () => {
  const site = mediaFixture();
  await site.tick(0);
  await site.command("start");
  await site.tick(250);
  await site.progress();
  const video = site.videos[0];
  video.emit("ended", false);
  await site.tick(150);
  assert.equal(site.state().mode, "running");
  video.ended = true;
  video.emit("ended");
  await site.tick(150);
  assert.equal(site.state().mode, "finished");
  assert.equal(site.journal.filter(({ event }) => event.includes("自然播放完毕")).length, 1);
  const existing = mediaFixture();
  existing.videos[0].ended = true;
  await existing.command("start");
  await existing.tick(400);
  assert.equal(existing.state().mode, "blocked");
});

test("a seek directly to the end invalidates prior completion evidence", async () => {
  const site = mediaFixture();
  await site.tick(0);
  await site.command("start");
  await site.tick(250);
  await site.progress();
  const video = site.videos[0];
  video.currentTime = video.duration;
  video.emit("seeking");
  video.ended = true;
  video.emit("ended");
  await site.tick(250);
  assert.equal(site.state().mode, "blocked");
  assert.equal(site.journal.some(({ event }) => event.includes("自然播放完毕")), false);
});

test("when Chrome asks for a real play gesture the generic adapter blocks without retrying", async () => {
  const site = mediaFixture({ lockPlay: true });
  await site.tick(0);
  await site.command("start");
  await site.tick(1000);
  assert.equal(site.state().mode, "blocked");
  assert.match(site.state().error, /要求本人播放/);
  assert.equal(site.plays(), 1);
  assert.equal(site.reloads(), 0);
});
