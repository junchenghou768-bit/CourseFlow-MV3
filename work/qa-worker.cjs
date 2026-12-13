"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const script = fs.readFileSync("outputs/BUCT-Course-Player/background.js", "utf8");
const manifest = JSON.parse(fs.readFileSync("outputs/BUCT-Course-Player/manifest.json", "utf8"));
const persisted = {};
const badges = new Map();
const tab = { id: 8, url: "https://jjfz.buct.edu.cn/jjfz/play?v_id=9&r_id=11&r=video&stg=1" };
const popup = { id: "test", url: "chrome-extension://test/popup.html" };
const content = (documentId, tabId = tab.id, url = tab.url) => ({
  id: "test", url, documentId, frameId: 0, tab: { id: tabId }
});
function boot() {
  let receive;
  let onRemoved;
  let haveContent = false;
  const injected = [];
  const chrome = {
    runtime: {
      id: "test",
      getManifest: () => manifest,
      getURL: (file) => "chrome-extension://test/" + file,
      onMessage: { addListener(fn) { receive = fn; } },
      onStartup: { addListener() {} }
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
      onRemoved: { addListener(fn) { onRemoved = fn; } }
    },
    action: {
      async setBadgeText({ tabId, text }) { badges.set(tabId, text); },
      async setBadgeBackgroundColor() {},
      async setTitle() {}
    },
    scripting: {
      async executeScript(target) { injected.push(structuredClone(target)); haveContent = true; }
    }
  };
  const context = vm.createContext({ chrome, URL, console });
  context.importScripts = (...files) => {
    for (const file of files) {
      vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/" + file, "utf8"), context, { filename: file });
    }
  };
  vm.runInContext(script, context);
  function request(message, sender) {
    return new Promise((resolve) => {
      if (!receive(message, sender, resolve)) resolve(null);
    });
  }
  return { request, injected, onRemoved: (id) => onRemoved(id) };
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
    files: ["routes.js", "checkpoint.js", "platform.js", "progress.js", "content.js", "catalog.js"]
  });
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
  console.log("Worker PASS: directory scope, authorized course and page transitions, persisted completion, retained filter, stale action rejection, and cleanup.");
}
check().catch((error) => { console.error(error); process.exitCode = 1; });

