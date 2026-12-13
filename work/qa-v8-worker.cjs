"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.resolve("outputs/BUCT-Course-Player/");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const manifest = JSON.parse(read("manifest.json"));
const persisted = {};
const badges = new Map();
const tab = { id: 8, url: "https://jjfz.buct.edu.cn/jjfz/play?v_id=9&r_id=11&r=video&stg=1" };
const popup = { id: "test", url: "chrome-extension://test/popup.html" };
const content = (documentId, tabId = tab.id, url = tab.url) => ({
  id: "test", url, documentId, frameId: 0, tab: { id: tabId }
});
function boot({ tabs, scripting, permissions, notifications, fetch, adapter, alarms = new Map() } = {}) {
  let receive;
  let onRemoved;
  let onStartup;
  let onUpdated;
  let onAlarm;
  let haveContent = false;
  const injected = [];
  const chrome = {
    runtime: {
      id: "test",
      getURL: (file) => "chrome-extension://test/" + file,
      getManifest: () => manifest,
      onMessage: { addListener(fn) { receive = fn; } },
      onStartup: { addListener(fn) { onStartup = fn; } }
    },
    storage: {
      local: {
        async get(key) { return { [key]: structuredClone(persisted[key]) }; },
        async set(fields) { Object.assign(persisted, structuredClone(fields)); },
        async remove(key) { delete persisted[key]; }
      }
    },
    tabs: {
      async query() { return [tab]; },
      async sendMessage(id, message) {
        if (!haveContent) throw new Error("No receiving end");
        return { id, message };
      },
      get: async () => tab,
      onRemoved: { addListener(fn) { onRemoved = fn; } },
      onUpdated: { addListener(fn) { onUpdated = fn; } },
      ...tabs
    },
    alarms: {
      async get(name) { return alarms.get(name); },
      async create(name, settings) { alarms.set(name, structuredClone(settings)); },
      async clear(name) { alarms.delete(name); },
      onAlarm: { addListener(fn) { onAlarm = fn; } }
    },
    notifications: notifications ?? { async create() {} },
    permissions: permissions ?? { async contains() { return false; }, async remove() {} },
    action: {
      async setBadgeText({ tabId, text }) { badges.set(tabId, text); },
      async setBadgeBackgroundColor() {},
      async setTitle() {}
    },
    scripting: {
      async executeScript(target) { injected.push(structuredClone(target)); haveContent = true; },
      ...scripting
    }
  };
  const context = vm.createContext({ chrome, URL, console, fetch, AbortController, setTimeout, clearTimeout,
    navigator: { userAgent: "Chrome/144.0.0.0 TEST_OS_INFO" } });
  context.importScripts = (...files) => {
    for (const file of files) vm.runInContext(read(file), context, { filename: file });
  };
  if (adapter) {
    context.importScripts("core/session.js", "core/task-state.js", "core/diagnostics.js", "core/alerts.js");
    context.courseFlowSession.start({ adapter, task: context.courseFlowTask,
      diagnostics: context.courseFlowDiagnostics.create(), alerts: context.courseFlowAlerts, scriptFiles: [] });
  } else {
    vm.runInContext(read("background.js"), context, { filename: "background.js" });
  }
  function request(message, sender) {
    return new Promise((resolve) => {
      if (!receive(message, sender, resolve)) resolve(null);
    });
  }
  return { request, injected, alarms,
    onRemoved: (id) => onRemoved(id), onStartup: () => onStartup(),
    onUpdated: (...args) => onUpdated(...args), onAlarm: (name) => onAlarm({ name }) };
}
async function check() {
  let worker = boot();
  let { request } = worker;
  const start = { type: "start", state: { mode: "running", phase: null, error: "" } };
  assert.equal(await request(start, { ...content("A"), frameId: 1 }), null);
  assert.match((await request(start, content("A", 8, "https://example.com/jjfz/play"))).error, /不是已适配/);
  const entryUrl = tab.url.replace("&r_id=11", "");
  assert.deepEqual((await request(start, content("A", 8, entryUrl))).state.mode, "running");
  assert.equal(badges.get(8), "▶");
  const competitor = await request(start, content("B", 18));
  assert.match(competitor.error, /另一课程标签页/);
  const { state } = await request({
    type: "save", revision: 1, state: { mode: "running", phase: { kind: "ack", episode: "11" }, error: "" }
  }, content("A"));
  assert.equal(state.phase.kind, "ack");
  worker = boot();
  request = worker.request;
  const reloaded = await request({ type: "attach" }, content("C", 8, tab.url.replace("r_id=11", "r_id=12")));
  assert.equal(reloaded.state.phase.kind, "ack");
  assert.equal(reloaded.state.documentId, "C");
  const stop = { type: "save", revision: 2, state: { mode: "stopped", phase: null, error: "" } };
  assert.match((await request(stop, content("A"))).error, /已变化/);
  assert.equal((await request(stop, content("C"))).state.mode, "stopped");
  assert.equal((await request({ type: "attach" }, content("D"))).state.mode, "stopped");
  for (let index = 0; index < 165; index++) {
    const result = await request({
      type: "record", revision: 3,
      entry: { event: "测试日志", course: "本机", episode: "测试集", detail: String(index), secret: "omitted" }
    }, content("D"));
    assert.equal(result.recorded, true);
  }
  const { journal } = await request({ type: "journal" }, popup);
  assert.equal(journal.length, 160);
  assert.equal(journal[0].detail, "5");
  assert.equal(journal.at(-1).detail, "164");
  assert.equal(journal.at(-1).secret, undefined);
  const inspect = await request({ type: "inspect" }, popup);
  assert.equal(inspect.id, 8);
  assert.deepEqual(worker.injected[0], {
    target: { tabId: 8 },
    files: [
      "core/interaction.js", "core/task-state.js", "core/diagnostics.js", "core/progress.js", "core/watchdog.js", "core/media.js",
      "adapters/buct/selectors.js", "adapters/buct/routes.js", "adapters/buct/navigation.js", "adapters/buct/diagnostics.js",
      "adapters/buct/checkpoint.js", "adapters/buct/platform.js", "adapters/buct/content.js", "adapters/buct/catalog.js", "adapters/buct/center.js"
    ]
  });
  assert.deepEqual(worker.injected[0].files, manifest.content_scripts[0].js);
  tab.url = "https://jjfz.buct.edu.cn/user";
  assert.match((await request({ type: "inspect" }, popup)).error, /播放页/);
  assert.equal(worker.injected.length, 1);
  const directory = "https://jjfz.buct.edu.cn/jjfz/lesson/video?lesson_id=5&required=1&stg=1";
  let current = (await request(start, content("E", 8, directory))).state;
  assert.equal(current.catalog.required, "1");
  assert.equal(current.course, null);
  const scope = (kind, fields, sender) => request({
    type: "save", revision: current.revision, state: { mode: "running", phase: { kind, ...fields }, error: "" }
  }, sender);
  current = (await scope("catalogOpen", { href: entryUrl, lectures: 1, name: "一讲" }, content("E", 8, directory))).state;
  assert.equal(current.course, "9/video/1");
  assert.equal(current.catalog.target.lectures, 1);
  assert.equal((await request({ type: "attach" }, content("outside", 8, entryUrl.replace("v_id=9", "v_id=10")))).state, null);
  current = (await request({ type: "attach" }, content("F", 8, entryUrl))).state;
  current = (await scope("catalogReturn", {}, content("F", 8, entryUrl))).state;
  assert.deepEqual(Array.from(current.catalog.done), ["9/video/1"]);
  assert.equal((await request({ type: "attach" }, content("outside", 8, directory.replace("&required=1", "")))).state, null);
  current = (await request({ type: "attach" }, content("G", 8, directory))).state;
  current = (await scope("catalogReady", {}, content("G", 8, directory))).state;
  assert.equal(current.catalog.target, null);
  assert.match((await scope("catalogPage", { href: directory.replace("lesson_id=5", "lesson_id=6") + "&page=2" },
    content("G", 8, directory))).error, /无法连接/);
  current = (await scope("catalogPage", { href: directory + "&page=2" }, content("G", 8, directory))).state;
  assert.equal(current.catalog.page, 2);
  assert.match(current.catalog.url, /required=1/);
  worker.onRemoved(8);
  await new Promise(setImmediate);
  assert.equal(persisted.buctSession, undefined);
  const center = "https://jjfz.buct.edu.cn/jjfz/lesson?stg=1";
  const main = content("center", 8, center);
  const all = directory.replace("&required=1", "");
  current = (await request(start, main)).state;
  assert.equal(current.center.stage, "1");
  assert.equal(current.catalog, null);
  assert.ok((await scope("centerOpen", { href: all.replace("&stg=1", "&stg=99"), required: 2 }, main)).error);
  current = (await scope("centerOpen", { href: all, required: 2, name: "第五课" }, main)).state;
  assert.equal(current.center.target.required, 2);
  assert.equal((await request({ type: "attach" }, content("wrong", 8, directory))).state, null);
  const allPage = content("all", 8, all);
  current = (await request({ type: "attach" }, allPage)).state;
  assert.ok((await scope("centerFilter", { href: directory.replace("lesson_id=5", "lesson_id=6") }, allPage)).error);
  current = (await scope("centerFilter", { href: directory }, allPage)).state;
  const requiredPage = content("required", 8, directory);
  current = (await request({ type: "attach" }, requiredPage)).state;
  current = (await scope("catalogOpen", { href: entryUrl, lectures: 2, name: "必修课件 A" }, requiredPage)).state;
  const play = content("play", 8, entryUrl);
  current = (await request({ type: "attach" }, play)).state;
  current = (await scope("catalogReturn", {}, play)).state;
  assert.deepEqual(Array.from(current.catalog.done), ["9/video/1"]);
  current = (await request({ type: "attach" }, requiredPage)).state;
  current = (await scope("centerReturn", { href: center }, requiredPage)).state;
  const returned = content("center-returned", 8, center);
  current = (await request({ type: "attach" }, returned)).state;
  assert.equal(current.center.target.lesson, "5");
  current = (await scope("centerReady", {}, returned)).state;
  assert.equal(current.center.target, null);
  current = (await scope("centerOpen", { href: all.replace("lesson_id=5", "lesson_id=6"), required: 2, name: "第六课" }, returned)).state;
  worker.onStartup();
  await new Promise(setImmediate);
  assert.equal(persisted.buctSession, undefined);
  assert.equal((await request({ type: "attach" }, main)).draft.lesson, "6");
  assert.equal((await request({ type: "discardCenterDraft" }, main)).discarded, true);
  assert.equal((await request({ type: "attach" }, main)).draft, undefined);
  console.log("Worker PASS: directory scope, authorized course and page transitions, persisted completion, retained filter, stale action rejection, and cleanup.");
}
if (require.main === module) check().catch((error) => { console.error(error); process.exitCode = 1; });

module.exports = { boot, persisted, badges, content, popup };

