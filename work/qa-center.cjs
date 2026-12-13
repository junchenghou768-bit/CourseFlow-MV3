"use strict";

const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const project = "outputs/BUCT-Course-Player/";
const scripts = [
  "core/interaction.js", "core/diagnostics.js", "adapters/buct/selectors.js", "adapters/buct/routes.js",
  "adapters/buct/navigation.js", "core/task-state.js", "adapters/buct/diagnostics.js", "adapters/buct/center.js"
].map((name) => fs.readFileSync(project + name, "utf8"));
const origin = "https://jjfz.buct.edu.cn";
const url = origin + "/jjfz/lesson?stg=69";
const catalog = (id) => "/jjfz/lesson/video?lesson_id=" + id + "&stg=69";
const value = (textContent) => ({ textContent });
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function fixture(courses, { initial = null, draft = null, now = 100, actionDelayMs = 0, restSettings = null } = {}) {
  let time = now;
  let state = initial;
  let receive;
  let timerKey = 0;
  const events = [];
  const snapshots = [];
  const clicks = [];
  const timers = new Map();
  const documentEvents = {};
  const links = new Map();
  function link(item) {
    if (links.has(item)) return links.get(item);
    const element = {
    textContent: item.linkText ?? "开始学习",
    target: item.target ?? "",
    closest: () => item.disabled ? {} : null,
    getAttribute: (name) => name === (item.linkTier === "primary" || !item.linkTier ? "url" : "href")
      ? item.badLink ?? catalog(item.id) : null,
      click: () => clicks.push(item.id)
    };
    links.set(item, element);
    return element;
  }
  const course = (item) => ({
    querySelector(selector) {
      if (selector === ":scope > a[href]") return {
        href: origin + catalog(item.id), querySelector: (inner) => value(inner.endsWith("h2") ? item.number : item.name)
      };
      if (selector.includes("self")) throw new Error("The controller tried to select a self-test");
      return null;
    },
    querySelectorAll(selector) {
      switch (selector) {
        case ":scope > .lesson_center_dl > dd": return [value("必读课件：" + item.required),
          value("已完成必读课件：" + item.completed), value("测试次数：--")];
        case ":scope > .lesson_center_a > a.study[url]":
          return !item.linkTier || item.linkTier === "primary" ? [link(item)] : [];
        case ":scope > .lesson_center_a > a.study[href]": return item.linkTier === "alternate" ? [link(item)] : [];
        case ":scope > .lesson_center_a > a:is([url], [href])":
          return item.linkTier === "text" ? [value("开始自测"), link(item)] : [];
        default: return [];
      }
    }
  });
  const list = { querySelectorAll: () => courses.map(course) };
  const document = { hidden: false, addEventListener: (name, callback) => { documentEvents[name] = callback; },
    querySelector(selector) {
      if (selector === ".lesson_center > h1") return value("课程中心");
      return list;
    } };
  const context = vm.createContext({ URL, console, Date: { now: () => time }, document, AbortController,
    location: { href: url, pathname: "/jjfz/lesson", reload: () => clicks.push("reload") }, window: { addEventListener() {} },
    MutationObserver: class { observe() {} },
    setTimeout(fn, delay) { timers.set(++timerKey, { fn, due: time + delay }); return timerKey; },
    clearTimeout(id) { timers.delete(id); },
    chrome: { runtime: { id: "test", onMessage: { addListener(fn) { receive = fn; } },
      async sendMessage(message) {
        if (message.type === "attach") return { state, draft };
        if (message.type === "discardCenterDraft") return { discarded: true };
        if (message.type === "visibility") return {};
        if (message.type === "skipRest") {
          state = { ...state, restUntil: null, revision: state.revision + 1 };
          return { state };
        }
        if (message.type === "skipped") {
          state = { ...state, skippedPages: { ...state.skippedPages, "center:69": message.count } };
          return { state };
        }
        events.push(message.entry.event);
        if (message.entry.snapshot) snapshots.push(message.entry.snapshot);
        let target = state?.center?.target ?? null;
        const phase = message.state.phase;
        const rest = phase?.verified && restSettings
          ? context.courseFlowTask.afterCourse(state, restSettings, phase.hasNext, time, () => 0)
          : { coursesSinceRest: state?.coursesSinceRest, restUntil: message.state.mode === "running" ? state?.restUntil : null };
        let deferred = phase?.resetReview ? [] : state?.center?.deferred ?? [];
        if (phase?.deferLesson) deferred = [...deferred, phase.deferLesson];
        if (message.state.phase?.kind === "centerReady") target = null;
        if (message.state.phase?.kind === "centerOpen") target = {
          lesson: new URL(message.state.phase.href).searchParams.get("lesson_id"),
          required: message.state.phase.required, name: message.state.phase.name
        };
        state = { ...message.state, ...rest, center: { stage: "69", url, target, deferred },
          skippedPages: phase?.resetReview ? {} : state?.skippedPages, revision: (state?.revision ?? 0) + 1 };
        return { state };
      } } }
  });
  for (const script of scripts.slice(0, -1)) vm.runInContext(script, context);
  const interaction = context.courseFlowInteraction;
  context.courseFlowInteraction = { ...interaction, inView: (element) => !element.covered,
    actionDelay: () => interaction.actionDelay((_, __, signal) => interaction.humanDelay(actionDelayMs, actionDelayMs, signal)) };
  vm.runInContext(scripts.at(-1), context);
  return { clicks, events, snapshots, state: () => state, now: () => time, routes: context.buctRoutes,
    link,
    message: (type, action) => new Promise((resolve) => receive({ type, action }, { id: "test" }, resolve)),
    visibility(hidden) { document.hidden = hidden; documentEvents.visibilitychange(); },
    async step() {
      await flush();
      const [key, job] = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0] ?? [];
      if (job) { timers.delete(key); time = job.due; job.fn(); }
      await flush();
    }
  };
}

const first = { id: 657, number: "第二课", name: "已读完的课", required: 3, completed: 3 };
const next = { id: 658, number: "第三课", name: "尚有必读课件", required: 2, completed: 1 };
const pendingReturn = {
  mode: "running", phase: { kind: "centerReturn" }, revision: 5,
  center: { stage: "69", url, target: { lesson: String(first.id), name: first.name, required: first.required } }
};

test("pausing during a course entry delay cancels the timer and never clicks its target", async () => {
  const site = fixture([first, next], { actionDelayMs: 1200 });
  await site.message("command", "start");
  await site.step();
  assert.equal(site.state().phase.kind, "centerOpen");
  assert.deepEqual(site.clicks, []);
  const paused = await site.message("command", "pause");
  assert.equal(paused.status.mode, "paused");
  await site.step();
  assert.deepEqual(site.clicks, []);
  await site.message("command", "resume");
  await site.step();
  await site.step();
  assert.deepEqual(site.clicks, [658]);
});

test("the learning button is rechecked at the end of its delay for a new obstruction", async () => {
  const site = fixture([next], { actionDelayMs: 1200 });
  await site.message("command", "start");
  await site.step();
  site.link(next).covered = true;
  await site.step();
  assert.deepEqual(site.clicks, []);
  site.link(next).covered = false;
  await site.step();
  await site.step();
  assert.deepEqual(site.clicks, [658]);
});

test("a verified course enters a timed rest and skips it without losing the next course", async () => {
  const site = fixture([first, next], { initial: pendingReturn, restSettings: { enabled: true, every: 1 } });
  await site.step();
  const rest = (await site.message("inspect")).status.restUntil;
  assert.equal(rest - site.now(), 60_000);
  assert.deepEqual(site.clicks, []);
  const resumed = await site.message("command", "skipRest");
  assert.equal(resumed.status.restUntil, null);
  await site.step();
  assert.ok(site.now() < rest);
  assert.deepEqual(site.clicks, [658]);
});

test("a refresh preserves the rest deadline and automatically starts the next course only when due", async () => {
  const site = fixture([first, next], { initial: pendingReturn, restSettings: { enabled: true, every: 1 } });
  await site.step();
  const reloaded = fixture([first, next], { initial: site.state(), now: site.now() + 5000 });
  await reloaded.step();
  assert.equal((await reloaded.message("inspect")).status.restUntil, site.state().restUntil);
  assert.deepEqual(reloaded.clicks, []);
  await reloaded.step();
  assert.equal(reloaded.now(), site.state().restUntil);
  assert.deepEqual(reloaded.clicks, [658]);
});

test("center recognizes native learning controls and selects the first lesson with unfinished material", async () => {
  const site = fixture([first, next]);
  const { status } = await site.message("inspect");
  assert.equal(status.completed, 1);
  assert.equal(status.remaining, 1);
  await site.message("command", "start");
  await site.step();
  assert.deepEqual(site.clicks, [658]);
  assert.equal(site.state().phase.required, 2);
  assert.equal(site.routes.read(origin + "/jjfz/lesson/exam?stg=69"), null);
  assert.equal(site.routes.read(url + "&keyword=partial"), null);
});

test("return reads the hub completion count before opening the next unfinished course", async () => {
  const site = fixture([first, next], { initial: pendingReturn });
  await site.step();
  assert.deepEqual(site.clicks, [658]);
  assert.deepEqual(site.events, ["已返回课程中心并核验本门课", "已选定下一门课的开始学习入口"]);
});

test("stale required counts wait 5, 15 and 30 seconds before their three reloads", async () => {
  const incomplete = { ...first, completed: 2 };
  let site = fixture([incomplete, next], { initial: pendingReturn });
  await site.step();
  assert.equal(site.state().phase.kind, "centerVerify");
  for (const [index, delay] of [5000, 15_000, 30_000].entries()) {
    assert.equal(site.state().phase.refreshAt - site.now(), delay);
    if (index) await site.step();
    await site.step();
    assert.deepEqual(site.clicks, ["reload"]);
    assert.equal(site.state().phase.recheckCount, index + 1);
    site = fixture([incomplete, next], { initial: site.state(), now: site.now() });
  }
  await site.step();
  assert.equal(site.state().mode, "blocked");
  assert.equal(site.snapshots.at(-1).title, "课程中心");
  assert.equal(site.snapshots.at(-1).dom.cards, true);
  assert.deepEqual(site.clicks, []);
  await site.message("command", "resume");
  assert.equal(site.state().phase.recheckCount, 0);
  assert.equal(site.state().phase.refreshAt - site.now(), 5000);
});

test("all verified materials finish; off-site or exam URLs cannot start", async () => {
  const complete = fixture([first]);
  await complete.message("command", "start");
  await complete.step();
  assert.equal(complete.state().mode, "finished");
  assert.deepEqual(complete.clicks, []);
  for (const badLink of ["https://other.example/jjfz/lesson/video?lesson_id=658&stg=69", "/jjfz/lesson/exam?lesson_id=658&stg=69"]) {
    const invalid = fixture([{ ...next, badLink }]);
    await invalid.message("command", "start");
    await invalid.step();
    assert.equal(invalid.state().mode, "blocked");
    assert.match(invalid.state().error, /跳过，待人工核对/);
    assert.deepEqual(invalid.clicks, []);
  }
});

test("a saved draft starts only after explicit resume and uses the page's current course counts", async () => {
  const draft = { version: 1, stage: "69", lesson: "657", name: first.name };
  const site = fixture([first, next], { draft });
  await site.step();
  assert.deepEqual(site.clicks, []);
  assert.equal((await site.message("inspect")).status.mode, "paused");
  await site.message("command", "resume");
  await site.step();
  assert.deepEqual(site.clicks, [658]);
});

test("fallback learning links must still open the same course in the same tab", async () => {
  for (const linkTier of ["alternate", "text"]) {
    const site = fixture([{ ...next, linkTier, linkText: "  开始学习\n" }]);
    assert.equal((await site.message("command", "start")).status.ready, true);
    await site.step();
    assert.deepEqual(site.clicks, [658]);
  }
  for (const attributes of [{ target: "_blank" }, { badLink: catalog(first.id) }, { linkText: "开始自测" }]) {
    const site = fixture([{ ...next, linkTier: "text", ...attributes }]);
    await site.message("command", "start");
    await site.step();
    assert.equal(site.state().mode, "blocked");
    assert.deepEqual(site.clicks, []);
  }
});

test("a count posted after 15 seconds is observed on the second reload before opening the next course", async () => {
  const pending = { ...first, completed: 2 };
  const begin = fixture([pending, next], { initial: pendingReturn });
  await begin.step();
  const started = begin.now();
  const publishedAt = started + 15_000;
  const readCourseCards = (now) => [now >= publishedAt ? first : pending, next];
  await begin.step();
  assert.equal(begin.now() - started, 5_000);
  assert.deepEqual(begin.clicks, ["reload"]);
  const firstReload = fixture(readCourseCards(begin.now()), { initial: begin.state(), now: begin.now() });
  await firstReload.step();
  assert.deepEqual(firstReload.clicks, []);
  await firstReload.step();
  assert.equal(firstReload.now() - started, 20_000);
  assert.deepEqual(firstReload.clicks, ["reload"]);
  const secondReload = fixture(readCourseCards(firstReload.now()), { initial: firstReload.state(), now: firstReload.now() });
  await secondReload.step();
  assert.deepEqual(secondReload.clicks, [658]);
  assert.equal(secondReload.state().phase.recheckCount, undefined);
});

test("an unavailable course does not stop a valid neighbor and stays pending at the end", async () => {
  const unavailable = { ...first, completed: 1, disabled: true };
  const site = fixture([unavailable, next]);
  await site.message("command", "start");
  await site.step();
  assert.deepEqual(site.clicks, [658]);
  assert.equal((await site.message("inspect")).status.skipped, 1);
  const onlyAvailableCompleted = fixture([unavailable, { ...next, completed: 2 }],
    { initial: { ...site.state(), phase: { kind: "centerReady" } } });
  await onlyAvailableCompleted.step();
  assert.equal(onlyAvailableCompleted.state().mode, "blocked");
  assert.match(onlyAvailableCompleted.state().error, /1 项已跳过/);
  assert.deepEqual(onlyAvailableCompleted.clicks, []);
});

test("a course with skipped materials is deferred instead of being repeatedly reopened", async () => {
  const incomplete = { ...first, completed: 2 };
  const initial = { ...pendingReturn, catalog: { key: "657/69/1" }, skippedPages: { "catalog:657/69/1:1": 1 } };
  const site = fixture([incomplete, next], { initial });
  await site.step();
  assert.deepEqual(site.clicks, [658]);
  assert.deepEqual(Array.from(site.state().center.deferred), ["657"]);
  assert.equal((await site.message("inspect")).status.skipped, 1);
});
