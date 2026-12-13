"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const { boot, persisted, content, popup } = require("./qa-v8-worker.cjs");

const source = fs.readFileSync("outputs/BUCT-Course-Player/core/alerts.js", "utf8");
const drain = () => new Promise(setImmediate);
const player = content("A");

function alertFixture(options = {}) {
  for (const key of Object.keys(persisted)) delete persisted[key];
  const notices = [];
  const worker = boot({ ...options, notifications: {
    async create(id, payload) { notices.push(structuredClone({ id, payload })); }
  } });
  function mode(value, type = "save", entry) {
    return worker.request({ type, revision: persisted.buctSession?.revision,
      state: { mode: value, phase: { kind: "playing", episode: "11" }, error: "" }, entry }, player);
  }
  return { worker, notices, mode };
}

test("each blocked or finished transition sends one silent desktop notification with a bundled icon", async () => {
  const site = alertFixture();
  await site.mode("running", "start");
  await site.mode("blocked", "save", { event: "暂停处理", snapshot: { pathname: "/jjfz/play", hidden: false, dialog: "blocked" } });
  await site.mode("blocked");
  await site.mode("running");
  await site.mode("finished");
  await site.mode("finished");
  await drain();
  assert.deepEqual(site.notices.map(({ id }) => id.split("-")[2]), ["blocked", "finished"]);
  assert.ok(site.notices.every(({ payload }) => payload.silent && payload.iconUrl.endsWith("assets/notification.png")));
  const evidence = persisted.buctJournal.find((line) => line.snapshot).snapshot;
  assert.equal(evidence.trace.at(-1).mode, "blocked");
  assert.equal(evidence.pathname, "/jjfz/play");
});

test("hidden notifications are deduplicated until a real visibility transition, including across worker wakes", async () => {
  const site = alertFixture();
  await site.mode("running", "start");
  await site.worker.request({ type: "visibility", hidden: true }, player);
  persisted.buctSession.hiddenSince -= 120_000;
  site.worker.onAlarm("buct-tab-health");
  site.worker.onAlarm("buct-tab-health");
  await drain();
  assert.equal(site.notices.length, 1);
  assert.equal(persisted.buctSession.hiddenAlertedAt, persisted.buctSession.hiddenSince);
  const newWorker = boot({ notifications: { async create() { site.notices.push("new worker"); } } });
  newWorker.onAlarm("buct-tab-health");
  await drain();
  assert.equal(site.notices.length, 1);
  await site.worker.request({ type: "visibility", hidden: false }, player);
  await site.worker.request({ type: "visibility", hidden: true }, player);
  persisted.buctSession.hiddenSince -= 120_000;
  site.worker.onAlarm("buct-tab-health");
  await drain();
  assert.equal(site.notices.length, 2);
});

test("a pending and failed webhook leaves the task responsive and logs a privacy-safe diagnostic", async () => {
  let completeFetch;
  const requests = [];
  const site = alertFixture({ permissions: { async contains() { return true; }, async remove() {} },
    fetch(url, init) {
      requests.push({ url, init });
      return new Promise((resolve, reject) => { completeFetch = reject; });
    } });
  await site.mode("running", "start");
  await site.mode("finished");
  await drain();
  assert.equal(requests.length, 0);
  const url = "https://alerts.example.org/incoming?token=PRIVATE_WEBHOOK_TOKEN";
  const saved = await site.worker.request({ type: "setWebhook", url }, popup);
  assert.equal(saved.webhookUrl, url);
  await site.mode("running", "start");
  await site.mode("blocked");
  await drain();
  assert.equal(persisted.buctSession.mode, "blocked");
  assert.equal(requests.length, 1);
  const request = requests[0].init;
  assert.equal(request.credentials, "omit");
  assert.equal(request.redirect, "error");
  assert.deepEqual(Object.keys(JSON.parse(request.body)).sort(), ["event", "message", "time"]);
  await site.mode("stopped");
  assert.equal(persisted.buctSession.mode, "stopped");
  completeFetch(new Error(url));
  await drain();
  assert.equal(persisted.buctJournal.at(-1).event, "Webhook 告警未发送");
  assert.doesNotMatch(JSON.stringify(persisted.buctJournal), /PRIVATE_WEBHOOK_TOKEN|alerts\.example/);
});

test("webhook validation requests exactly one host and restricts sending to authorized HTTPS endpoints", async () => {
  const context = vm.createContext({ URL });
  vm.runInContext(source, context);
  const { endpoint } = context.courseFlowAlerts;
  for (const value of ["http://example.org/", "https://*/", "https://user:pass@example.org/", "https://example.org/#ref", "https:example.org"]) {
    assert.equal(endpoint(value), null);
  }
  assert.equal(endpoint("https://example.org:7443/webhook?key=abcd").permission, "https://example.org/*");
  const site = alertFixture();
  assert.match((await site.worker.request({ type: "setWebhook", url: "https://example.org/hook" }, popup)).error, /尚未授权/);
  assert.equal(persisted.buctWebhookUrl, undefined);
});

test("disabling a webhook during its permission check prevents the pending event from being sent", async () => {
  let allowSend;
  let checks = 0;
  let calls = 0;
  const site = alertFixture({ permissions: { async contains() {
    if (checks++ === 0) return true;
    return new Promise((resolve) => { allowSend = resolve; });
  }, async remove() {} }, fetch() { calls++; } });
  await site.worker.request({ type: "setWebhook", url: "https://alerts.example.org/incoming" }, popup);
  await site.mode("running", "start");
  await site.mode("finished");
  await drain();
  await site.worker.request({ type: "setWebhook", url: "" }, popup);
  allowSend(true);
  await drain();
  assert.equal(calls, 0);
});

test("the webhook deadline aborts the request and reports only the timeout category", async () => {
  let timeout;
  const context = vm.createContext({ URL, AbortController, clearTimeout: () => {},
    setTimeout(fn, ms) { assert.equal(ms, 5000); timeout = fn; return 1; },
    fetch: (_, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("PRIVATE_TOKEN")));
    }) });
  vm.runInContext(source, context);
  const result = context.courseFlowAlerts.postWebhook({ url: "https://example.org/hooks" }, "hidden");
  timeout();
  assert.equal(await result, "Webhook 发送超时。");
});

test("the worker forwards both mute settings immediately to the active playback page", async () => {
  const forwarded = [];
  const site = alertFixture({ tabs: { async sendMessage(tabId, message, options) {
    forwarded.push(structuredClone({ tabId, message, options }));
    return { applied: true };
  } } });
  for (const enabled of [true, false]) {
    const result = await site.worker.request({ type: "setMutedPlayback", enabled }, popup);
    assert.equal(result.applied, true);
    assert.equal(persisted.buctMutedAutoplayRetry, enabled);
  }
  assert.deepEqual(forwarded, [true, false].map((enabled) => ({ tabId: 8,
    message: { type: "setMutedPlayback", enabled }, options: { frameId: 0 } })));
});
