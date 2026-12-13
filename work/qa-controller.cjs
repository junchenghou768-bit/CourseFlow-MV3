"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const test = require("node:test");
const interaction = fs.readFileSync("outputs/BUCT-Course-Player/core/interaction.js", "utf8");
const mediaControls = fs.readFileSync("outputs/BUCT-Course-Player/core/media.js", "utf8");
const diagnosticCore = fs.readFileSync("outputs/BUCT-Course-Player/core/diagnostics.js", "utf8");
const controller = fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/content.js", "utf8");
const progress = fs.readFileSync("outputs/BUCT-Course-Player/core/progress.js", "utf8");
const checkpoints = fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/checkpoint.js", "utf8");
const selectors = fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/selectors.js", "utf8");
const watchdog = fs.readFileSync("outputs/BUCT-Course-Player/core/watchdog.js", "utf8");
const taskState = fs.readFileSync("outputs/BUCT-Course-Player/core/task-state.js", "utf8");
const diagnostics = fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/diagnostics.js", "utf8");
const flush = async () => { for (let index = 0; index < 28; index++) await Promise.resolve(); };

function environment(initial = null, settings = {}) {
  let clock = 60000;
  let timerId = 0;
  let state = initial;
  let current;
  let mutedPreference = settings.mutedPreference;
  const jobs = new Map();
  const completed = new Set();
  const acknowledgements = [];
  const switches = [];
  const returns = [];
  const reloads = [];
  const events = [];
  const post = (fn, delay) => {
    jobs.set(++timerId, { fn, at: clock + delay });
    return timerId;
  };
  const cancel = (key) => jobs.delete(key);
  async function tick(elapsed) {
    const until = clock + elapsed;
    await flush();
    for (let spent = 0; spent < 10000; spent++) {
      const next = [...jobs.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) {
        clock = until;
        await flush();
        return;
      }
      const [id, job] = next;
      jobs.delete(id);
      clock = job.at;
      job.fn();
      await flush();
    }
    throw new Error("Unexpected timer loop");
  }
  class TestDate extends Date { static now() { return clock; } }
  function newDocument(episode, delayed = false) {
    current?.pagehide?.();
    const doc = {
      episode, observe: null, dialog: null, onMessage: null, pagehide: null,
      listeners: new Map(), documentEvents: new Map(), playClicks: 0, muteAtClick: [], checkpointClicks: 0, delayed, errors: []
    };
    let motionGeneration = 0;
    const media = {
      paused: true, ended: false, seeking: false, readyState: delayed ? 1 : 4,
      networkState: delayed ? 2 : 1, playbackRate: 1, currentTime: 0, duration: 5, muted: false,
      error: null, emit(type) { doc.listeners.get(type)?.({ type }); },
      addEventListener(type, fn) { doc.listeners.set(type, fn); },
      removeEventListener(type) { doc.listeners.delete(type); },
      pause() { motionGeneration++; this.paused = true; this.emit("pause"); }
    };
    function play() {
      const generation = ++motionGeneration;
      media.paused = false;
      media.networkState = 1;
      media.readyState = 4;
      media.emit("play");
      media.emit("playing");
      const step = () => {
        if (current !== doc || media.paused || generation !== motionGeneration) return;
        media.currentTime += 0.25;
        media.emit("timeupdate");
        post(step, 250);
      };
      post(step, 250);
    }
    const control = { button: { click() {
      doc.playClicks++;
      doc.muteAtClick.push(media.muted);
      if (!doc.delayed && (!settings.autoplayBlocked || (media.muted && settings.mutedWorks))) play();
    } }, source: "测试原生播放键" };
    const document = {
      hidden: false, documentElement: {}, querySelector: () => null,
      addEventListener(type, fn) { doc.documentEvents.set(type, fn); },
      removeEventListener(type) { doc.documentEvents.delete(type); },
      createElement: () => ({ setAttribute() {}, style: {}, remove() {} })
    };
    const episodeLinks = new Map((settings.episodes ?? ["11", "12", "13"]).map((id) => [id, {
      available: true,
      click() {
        assert.equal(completed.has(episode), true, "switched without platform green marker");
        assert.equal(state.phase.kind, "switch", "switch did not persist before navigation");
        switches.push(id);
        newDocument(id);
      }
    }]));
    const platform = {
      DIALOGS: ".dialog", isFullscreenOverlay: () => false, course: () => "测试课程",
      episode: () => "测试分集 " + episode, pageDialog: () => doc.dialog, speedOptions: () => [],
      media: () => media, playControl: () => control, playerDocuments: () => [document],
      directoryReturn: () => settings.back ?? { type: "catalog", lesson: "657", stage: "69" },
      checkpointReady: (button) => button.available, inaccessiblePlayerFrame: () => false,
      playlist() {
        const entries = (settings.episodes ?? ["11", "12", "13"]).map((id) => ({
          id, name: "分集 " + id, completed: completed.has(id),
          link: episodeLinks.get(id)
        }));
        return { ready: true, current: entries.find(({ id }) => id === episode), entries };
      }
    };
    const context = vm.createContext({
      buctPlatform: platform, Date: TestDate, performance: { now: () => clock },
      setTimeout: post, clearTimeout: cancel, AbortController, HTMLMediaElement: { NETWORK_LOADING: 2, HAVE_FUTURE_DATA: 3 },
      MutationObserver: class { constructor(fn) { doc.observe = fn; } observe() {} disconnect() {} },
      document,
      location: {
        pathname: "/jjfz/play",
        assign(url) { returns.push(url); doc.pagehide(); },
        reload() {
          assert.equal(state.phase.kind, "watchdog");
          assert.equal(state.phase.step, "reload");
          reloads.push(episode);
          const replacement = newDocument(episode, settings.failRecoveryAfterReload);
          if (settings.resumeAfterReload) replacement.bookmark();
        }
      },
      window: { addEventListener(type, fn) { if (type === "pagehide") doc.pagehide = fn; } },
      console: { warn: (error) => doc.errors.push(error) },
      chrome: {
        storage: { local: { async get(key) { return { [key]: settings.mutedPreference }; } } },
        runtime: {
          id: "fixture",
          onMessage: { addListener(fn) { doc.onMessage = fn; } },
          async sendMessage(message) {
            if (message.type === "attach") return { state: structuredClone(state), mutedPlayback: mutedPreference };
            if (message.type === "visibility") return {};
            if (message.entry) events.push(structuredClone(message.entry));
            if (message.type === "record") return { recorded: true };
            state = { ...message.state, catalog: state?.catalog, revision: (state?.revision ?? 0) + 1 };
            return { state: structuredClone(state) };
          }
        }
      }
    });
    doc.command = (action) => new Promise((resolve) => doc.onMessage({ type: "command", action }, { id: "fixture" }, resolve));
    doc.inspect = () => new Promise((resolve) => doc.onMessage({ type: "inspect" }, { id: "fixture" }, resolve));
    doc.setMute = (enabled) => new Promise((resolve) => {
      mutedPreference = enabled;
      doc.onMessage({ type: "setMutedPlayback", enabled }, { id: "fixture" }, resolve);
    });
    doc.finish = () => {
      media.paused = true;
      media.ended = true;
      media.emit("ended");
      doc.dialog = { kind: "finish", button: { available: true, click() {
        assert.equal(state.phase.kind, "ack", "ack did not persist before native confirm");
        acknowledgements.push(episode);
        doc.dialog = null;
        post(() => { completed.add(episode); newDocument(episode); }, 300);
      } } };
      return doc.dialog.button;
    };
    doc.checkpoint = ({ accepts = true, resumes = true } = {}) => {
      const button = {
        available: true,
        contains: (element) => element === button,
        click() {
          doc.checkpointClicks++;
          if (accepts) doc.dialog = null;
          if (accepts && resumes) play();
        }
      };
      doc.dialog = { kind: "checkpoint", button };
      media.pause();
      return (isTrusted) => {
        doc.documentEvents.get("click")({ isTrusted, target: button });
        doc.dialog = null;
        play();
      };
    };
    doc.play = play;
    doc.stall = ({ paused = false, manual = false } = {}) => {
      motionGeneration++;
      media.readyState = 2;
      media.networkState = 2;
      media.emit("waiting");
      if (manual) doc.documentEvents.get("click")({ isTrusted: true, target: { closest: () => media } });
      if (paused) media.pause();
    };
    doc.setHidden = (hidden) => {
      document.hidden = hidden;
      doc.documentEvents.get("visibilitychange")();
    };
    doc.bookmark = () => {
      const button = { available: true, clicked: 0, click() {
        this.clicked++;
        doc.dialog = null;
        media.currentTime = 32;
        play();
      } };
      doc.dialog = { kind: "resume", button };
      return button;
    };
    doc.media = media;
    current = doc;
    vm.runInContext(interaction, context);
    vm.runInContext(mediaControls, context);
    vm.runInContext(diagnosticCore, context);
    vm.runInContext(selectors, context);
    vm.runInContext(checkpoints, context);
    vm.runInContext(progress, context);
    vm.runInContext(watchdog, context);
    vm.runInContext(taskState, context);
    const actions = context.courseFlowInteraction;
    const delay = settings.actionDelayMs ?? 0;
    context.courseFlowInteraction = { ...actions, actionDelay: () => actions.actionDelay((_, __, signal) => actions.humanDelay(delay, delay, signal)) };
    vm.runInContext(diagnostics, context);
    vm.runInContext(controller, context);
    return doc;
  }
  return {
    newDocument, tick, switches, acknowledgements, events, returns, reloads,
    get state() { return state; },
    get current() { return current; }
  };
}

test("pausing during the ordinary confirmation delay never acknowledges until explicitly resumed", async () => {
  const site = environment(null, { actionDelayMs: 1200 });
  const page = site.newDocument("11");
  await page.command("start");
  await site.tick(2500);
  page.finish();
  await site.tick(100);
  assert.equal(site.state.phase.kind, "ack");
  assert.equal((await page.command("pause")).status.mode, "paused");
  await site.tick(2000);
  assert.deepEqual(site.acknowledgements, []);
  await page.command("resume");
  await site.tick(1400);
  assert.deepEqual(site.acknowledgements, ["11"]);
});

test("a replaced finish button cannot be clicked by the old delayed action", async () => {
  const site = environment(null, { actionDelayMs: 1200 });
  const page = site.newDocument("11");
  await page.command("start");
  await site.tick(2500);
  const old = page.finish();
  old.click = () => assert.fail("replaced confirmation received a click");
  await site.tick(500);
  page.finish();
  await site.tick(700);
  assert.deepEqual(site.acknowledgements, []);
  await site.tick(2000);
  assert.deepEqual(site.acknowledgements, ["11"]);
});

test("a hidden checkpoint cancels the delayed click and the visible page restarts its full wait", async () => {
  const site = environment(null, { actionDelayMs: 1200 });
  const page = site.newDocument("11");
  await page.command("start");
  await site.tick(2500);
  page.checkpoint();
  await site.tick(500);
  page.setHidden(true);
  await site.tick(500);
  page.setHidden(false);
  await site.tick(1150);
  assert.equal(page.checkpointClicks, 0);
  await site.tick(1000);
  assert.equal(page.checkpointClicks, 1);
});

test("stopping during the delayed episode switch leaves the verified episode in place", async () => {
  const site = environment(null, { actionDelayMs: 1200 });
  const page = site.newDocument("11");
  await page.command("start");
  await site.tick(2500);
  page.finish();
  await site.tick(2900);
  assert.equal(site.state.phase.kind, "switch");
  const current = site.current;
  assert.equal((await current.command("stop")).status.mode, "stopped");
  await site.tick(2400);
  assert.deepEqual(site.switches, []);
  assert.equal(site.current, current);
});

test("two consecutive course transitions require fresh green markers and confirmed native playback", async () => {
  const site = environment();
  const first = site.newDocument("11");
  await site.tick(1);
  await first.command("start");
  await site.tick(2200);
  assert.equal(site.state.phase.kind, "playing");
  assert.equal(first.playClicks, 1);
  first.finish();
  await site.tick(200);
  assert.deepEqual(site.acknowledgements, ["11"]);
  assert.deepEqual(site.switches, []);
  await site.tick(3600);
  assert.equal(site.current.episode, "12");
  assert.equal(site.state.phase.kind, "playing");
  assert.equal(site.current.playClicks, 1);
  site.current.finish();
  await site.tick(3800);
  assert.deepEqual(site.switches, ["12","13"]);
  assert.deepEqual(site.acknowledgements, ["11","12"]);
  assert.equal(site.state.phase.episode, "13");
  assert.equal(site.state.phase.kind, "playing");
  assert.equal(site.events.filter(({ event }) => event === "已确认真实播放").length, 3);
  assert.deepEqual(first.errors, []);
});

test("a media load observed beyond the short deadline still gets time after canplay", async () => {
  const site = environment();
  const doc = site.newDocument("11", true);
  await site.tick(1);
  await doc.command("start");
  await site.tick(17000);
  assert.equal(site.state.mode, "running");
  assert.equal(doc.playClicks, 1);
  doc.media.networkState = 1;
  doc.media.readyState = 4;
  doc.media.emit("canplay");
  await site.tick(200);
  assert.equal(site.state.mode, "running");
  doc.play();
  await site.tick(1000);
  assert.equal(site.state.phase.kind, "playing");
  assert.equal(doc.playClicks, 1);
});

test("later native playback resumes a timed-out startup only when time increases", async () => {
  const site = environment();
  const doc = site.newDocument("11", true);
  await site.tick(1);
  await doc.command("start");
  await site.tick(47500);
  assert.equal(site.state.mode, "blocked");
  assert.equal(site.state.phase.kind, "manualPlay");
  const error = site.events.findLast(({ event }) => event === "暂停处理");
  assert.equal(error.module, "播放启动");
  assert.match(error.detail, /readyState=1/);
  doc.play();
  await site.tick(100);
  assert.equal(site.state.mode, "blocked");
  await site.tick(850);
  assert.equal(site.state.phase.kind, "playing");
  assert.equal(doc.playClicks, 1);
});

test("two long checkpoints use one native click each then require real progress", async () => {
  const site = environment();
  const doc = site.newDocument("11");
  await site.tick(1);
  await doc.command("start");
  await site.tick(2100);
  for (let count = 1; count <= 2; count++) {
    doc.checkpoint();
    await site.tick(170);
    assert.equal(site.state.phase.kind, "checkpointAuto");
    assert.equal(doc.checkpointClicks, count);
    await site.tick(900);
    assert.equal(site.state.phase.kind, "playing");
    assert.equal(site.state.phase.episode, "11");
  }
  assert.equal(doc.playClicks, 1);
  assert.deepEqual(site.switches, []);
});

test("an ignored checkpoint button is attempted once and then requires genuine page action", async () => {
  const site = environment();
  const doc = site.newDocument("11");
  await site.tick(1);
  await doc.command("start");
  await site.tick(2100);
  const continued = doc.checkpoint({ accepts: false });
  await site.tick(17000);
  assert.equal(site.state.mode, "blocked");
  assert.equal(site.state.phase.attempted, true);
  assert.equal(doc.checkpointClicks, 1);
  continued(true);
  await site.tick(950);
  assert.equal(site.state.phase.kind, "playing");
  assert.equal(doc.checkpointClicks, 1);
});

test("answers from an older version with a still-visible checkpoint can resume", async () => {
  const site = environment({ mode: "blocked", phase: { kind: "checkpoint", episode: "11" }, revision: 2 });
  const doc = site.newDocument("11");
  doc.checkpoint();
  await site.tick(2200);
  assert.equal(site.state.phase.kind, "playing");
  assert.equal(doc.checkpointClicks, 1);
  assert.equal(doc.playClicks, 0);
});

test("closing a checkpoint does not confirm playback when progress never starts", async () => {
  const site = environment();
  const doc = site.newDocument("11");
  await site.tick(1);
  await doc.command("start");
  await site.tick(2100);
  const countBeforeCheckpoint = site.events.filter(({ event }) => event === "已确认真实播放").length;
  doc.checkpoint({ resumes: false });
  await site.tick(1000);
  assert.equal(site.state.phase.step, "verify");
  await site.tick(46000);
  assert.equal(site.state.mode, "blocked");
  assert.equal(site.state.phase.attempted, true);
  assert.equal(doc.checkpointClicks, 1);
  assert.equal(site.events.filter(({ event }) => event === "已确认真实播放").length, countBeforeCheckpoint);
});

test("page reload restores an already claimed checkpoint without another click", async () => {
  const site = environment();
  const first = site.newDocument("11");
  await site.tick(1);
  await first.command("start");
  await site.tick(2100);
  first.checkpoint({ accepts: false });
  await site.tick(200);
  assert.equal(first.checkpointClicks, 1);
  const reloaded = site.newDocument("11");
  reloaded.checkpoint({ accepts: false });
  await site.tick(17000);
  assert.equal(site.state.mode, "blocked");
  assert.equal(reloaded.checkpointClicks, 0);
});

test("the automation pauses on an unrelated visible dialog", async () => {
  const site = environment();
  const doc = site.newDocument("11");
  await site.tick(1);
  await doc.command("start");
  await site.tick(2100);
  const button = { count: 0, click() { this.count++; } };
  doc.dialog = { kind: "blocked", button };
  doc.media.pause();
  await site.tick(200);
  assert.equal(site.state.mode, "blocked");
  assert.equal(button.count, 0);
});

test("user pause stays paused when the user plays manually", async () => {
  const site = environment();
  const doc = site.newDocument("11");
  await site.tick(1);
  await doc.command("start");
  await site.tick(2200);
  await doc.command("pause");
  doc.play();
  await site.tick(1000);
  assert.equal(site.state.mode, "paused");
});

function fromCatalog(lectures) {
  return {
    mode: "running", phase: { kind: "catalogOpen" }, revision: 2,
    catalog: {
      lesson: "657", stage: "69", required: "1",
      url: "https://jjfz.buct.edu.cn/jjfz/lesson/video?lesson_id=657&required=1&stg=69",
      target: { name: "模拟课程", lectures }
    }
  };
}

test("a single-lecture course returns to the captured directory after its green mark", async () => {
  const state = fromCatalog(1);
  const site = environment(state, { episodes: ["11"] });
  const doc = site.newDocument("11");
  await site.tick(2200);
  assert.equal(site.state.phase.kind, "playing");
  doc.finish();
  await site.tick(230);
  assert.equal(site.returns.length, 0);
  await site.tick(1500);
  assert.deepEqual(site.returns, [state.catalog.url]);
  assert.equal(site.state.phase.kind, "catalogReturn");
});

test("a multi-lecture course stays inside until every lecture is green", async () => {
  const state = fromCatalog(2);
  const site = environment(state, { episodes: ["11", "12"] });
  const first = site.newDocument("11");
  await site.tick(2300);
  first.finish();
  await site.tick(3800);
  assert.equal(site.current.episode, "12");
  assert.equal(site.state.phase.kind, "playing");
  assert.deepEqual(site.returns, []);
  site.current.finish();
  await site.tick(1800);
  assert.deepEqual(site.returns, [state.catalog.url]);
});

test("a directory run uses the normal saved-progress button before proving playback", async () => {
  const site = environment(fromCatalog(1), { episodes: ["11"] });
  const doc = site.newDocument("11");
  const bookmark = doc.bookmark();
  await site.tick(2500);
  assert.equal(bookmark.clicked, 1);
  assert.equal(doc.playClicks, 0);
  assert.equal(site.state.phase.kind, "playing");
});

test("a course pointing back to a different directory does not start", async () => {
  const site = environment(fromCatalog(1),
    { episodes: ["11"], back: { type: "catalog", lesson: "658", stage: "69" } });
  const doc = site.newDocument("11");
  await site.tick(2200);
  assert.equal(site.state.mode, "blocked");
  assert.equal(doc.playClicks, 0);
  assert.deepEqual(site.returns, []);
});

test("an observed buffering pause gets one native restart and real playback confirmation", async () => {
  const site = environment();
  const doc = site.newDocument("11");
  await doc.command("start");
  await site.tick(2500);
  assert.equal(site.state.phase.kind, "playing");
  doc.stall({ paused: true });
  await site.tick(59_999);
  assert.equal(doc.playClicks, 1);
  assert.ok(!site.events.some(({ event }) => event === "看门狗发现播放停滞"));
  await site.tick(3000);
  assert.equal(doc.playClicks, 2);
  assert.equal(site.state.phase.kind, "playing");
  assert.ok(site.events.some(({ event }) => event === "看门狗确认播放已恢复"));
  assert.deepEqual(site.reloads, []);
});

test("buffering while unpaused does not toggle pause, and reload uses the saved position", async () => {
  const site = environment(null, { resumeAfterReload: true });
  const doc = site.newDocument("11");
  await doc.command("start");
  await site.tick(2500);
  doc.stall();
  await site.tick(80_000);
  assert.equal(doc.playClicks, 1);
  assert.deepEqual(site.reloads, ["11"]);
  assert.equal(site.state.phase.kind, "playing");
  assert.equal(site.current.episode, "11");
  assert.ok(site.current.media.currentTime > 32);
});

test("a network media error after confirmed playback goes through the same bounded recovery", async () => {
  const site = environment();
  const doc = site.newDocument("11");
  await doc.command("start");
  await site.tick(2500);
  doc.delayed = true;
  doc.media.error = { code: 2 };
  doc.media.pause();
  doc.media.emit("error");
  await site.tick(60_500);
  assert.equal(site.state.phase.step, "restart");
  await site.tick(18_000);
  assert.deepEqual(site.reloads, ["11"]);
  assert.equal(site.state.phase.kind, "playing");
});

test("two failed stages block and do not retry another native restart or reload", async () => {
  const site = environment(null, { failRecoveryAfterReload: true });
  const doc = site.newDocument("11");
  await doc.command("start");
  await site.tick(2500);
  doc.delayed = true;
  doc.stall({ paused: true });
  await site.tick(124_000);
  assert.equal(doc.playClicks, 2);
  assert.deepEqual(site.reloads, ["11"]);
  assert.equal(site.state.mode, "blocked");
  assert.match(site.state.error, /原生恢复和页面刷新/);
  await site.tick(120_000);
  assert.deepEqual(site.reloads, ["11"]);
  assert.equal(site.current.playClicks, 1);
});

test("trusted native pause and popup pause prevent recovery even with buffering evidence", async () => {
  for (const manual of ["native", "popup", "unclassified"]) {
    const site = environment();
    const doc = site.newDocument("11");
    await doc.command("start");
    await site.tick(2500);
    if (manual === "native") doc.stall({ paused: true, manual: true });
    else if (manual === "popup") await doc.command("pause");
    else doc.media.pause();
    await site.tick(135_000);
    assert.equal(doc.playClicks, 1);
    assert.deepEqual(site.reloads, []);
    assert.ok(!site.events.some(({ event }) => event.includes("看门狗")));
  }
});

test("hidden tabs and visible dialogs reset the 60-second stall observation", async () => {
  for (const condition of ["hidden", "dialog"]) {
    const site = environment();
    const doc = site.newDocument("11");
    await doc.command("start");
    await site.tick(2500);
    doc.stall();
    await site.tick(46_000);
    if (condition === "hidden") doc.setHidden(true);
    else {
      doc.bookmark();
      doc.media.emit("waiting");
    }
    await site.tick(120_000);
    assert.deepEqual(site.reloads, []);
    if (condition === "hidden") doc.setHidden(false);
    else {
      doc.dialog = null;
      doc.media.emit("waiting");
    }
    await site.tick(46_000);
    assert.ok(!site.events.some(({ event }) => event === "看门狗发现播放停滞"));
    await site.tick(16_000);
    assert.ok(site.events.some(({ event }) => event === "看门狗发现播放停滞"));
  }
});

test("a dialog arriving during recovery suspends the pending reload", async () => {
  const site = environment();
  const doc = site.newDocument("11");
  await doc.command("start");
  await site.tick(2500);
  doc.stall();
  await site.tick(61_000);
  assert.equal(site.state.phase.step, "restart");
  doc.bookmark();
  doc.media.emit("waiting");
  await site.tick(120_000);
  assert.deepEqual(site.reloads, []);
  doc.dialog = null;
  doc.media.emit("waiting");
  await site.tick(8000);
  assert.deepEqual(site.reloads, []);
  await site.tick(8000);
  assert.deepEqual(site.reloads, ["11"]);
});

test("default muted playback is applied before the first native click even when audible playback would work", async () => {
  const site = environment();
  const doc = site.newDocument("11");
  await doc.command("start");
  await site.tick(2600);
  assert.deepEqual(doc.muteAtClick, [true]);
  assert.equal(site.state.phase.kind, "playing");
  assert.equal((await doc.inspect()).status.mutedAutoplay, true);
});

test("changing the preference applies to a playing video immediately and keeps the original document", async () => {
  const site = environment(null, { mutedPreference: false });
  const doc = site.newDocument("11");
  await doc.command("start");
  await site.tick(2500);
  assert.deepEqual(doc.muteAtClick, [false]);
  assert.equal((await doc.setMute(true)).applied, true);
  assert.equal(doc.media.muted, true);
  doc.media.muted = false;
  doc.media.emit("volumechange");
  assert.equal(doc.media.muted, true);
  await doc.setMute(false);
  assert.equal(doc.media.muted, false);
  doc.media.emit("volumechange");
  assert.equal(doc.media.muted, false);
  assert.equal(site.current, doc);
  assert.equal(doc.playClicks, 1);
});

test("muting persists across native episode transitions, including each new first click", async () => {
  const site = environment(null, { autoplayBlocked: true, mutedWorks: true });
  const first = site.newDocument("11");
  await first.command("start");
  await site.tick(2500);
  assert.deepEqual(first.muteAtClick, [true]);
  first.finish();
  await site.tick(4000);
  assert.equal(site.current.episode, "12");
  assert.deepEqual(site.current.muteAtClick, [true]);
  assert.equal(site.state.phase.kind, "playing");
});

test("a browser or player that still refuses to start enters blocked with a media snapshot", async () => {
  const site = environment(null, { autoplayBlocked: true });
  const doc = site.newDocument("11");
  await doc.command("start");
  await site.tick(15_000);
  assert.equal(site.state.mode, "blocked");
  assert.deepEqual(doc.muteAtClick, [true]);
  const evidence = site.events.at(-1).snapshot;
  assert.equal(evidence.pathname, "/jjfz/play");
  assert.equal(evidence.media.paused, true);
  assert.equal(evidence.media.readyState, 4);
});

test("a saved mute preference does not interact with a verification dialog", async () => {
  const site = environment();
  const doc = site.newDocument("11");
  doc.dialog = { kind: "blocked" };
  await doc.command("start");
  await site.tick(2500);
  assert.deepEqual(doc.muteAtClick, []);
  assert.equal(site.state.mode, "blocked");
});

