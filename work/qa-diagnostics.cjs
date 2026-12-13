"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");

const context = vm.createContext({});
vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/core/diagnostics.js", "utf8"), context);
vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/diagnostics.js", "utf8"), context);
const { snapshot, appendTrace, exportBundle } = context.buctDiagnostics;

test("a snapshot contains only bounded diagnostics and no identity, HTML, query or credentials", () => {
  const raw = { pathname: "/jjfz/play", title: "视频播放页 - PRIVATE_NAME", hidden: true,
    dialog: "checkpoint", cookie: "PRIVATE_COOKIE", html: "<div>PRIVATE_HTML</div>",
    dom: { video: true, player: false, heading: "PRIVATE_STUDENT_ID", token: true },
    media: { paused: false, readyState: 4, networkState: 2, currentTime: 12.345, source: "https://example.org/?token=secret" } };
  const safe = structuredClone(snapshot(raw, [{ mode: "running", phase: "playing", user: "PRIVATE_NAME" }]));
  assert.deepEqual(safe, {
    pathname: "/jjfz/play", title: "视频播放页", hidden: true, dialog: "checkpoint", dom: { player: false, video: true },
    media: { paused: false, readyState: 4, networkState: 2, currentTime: 12.35 },
    trace: [{ mode: "running", phase: "playing", step: null }]
  });
  const unknown = snapshot({ pathname: "/member/PRIVATE_ID?token=secret", title: "PRIVATE_NAME",
    media: { currentTime: Infinity, readyState: 999 } });
  assert.equal(unknown.pathname, null);
  assert.equal(unknown.title, "其他页面");
  assert.equal(unknown.media.currentTime, null);
  assert.equal(unknown.media.readyState, null);
});

test("the trace has five sanitized transitions and collapses repeated state entries", () => {
  let trace = [];
  for (const kind of ["centerOpen", "centerFilter", "catalogOpen", "ready", "playing", "watchdog"]) {
    trace = appendTrace(trace, { mode: "running", phase: { kind, learner: "PRIVATE_ID" } });
  }
  trace = appendTrace(trace, { mode: "running", phase: { kind: "watchdog", step: "restart" } });
  assert.equal(trace.length, 5);
  assert.equal(trace[0].phase, "catalogOpen");
  const same = appendTrace(trace, { mode: "running", phase: { kind: "watchdog", step: "restart" } });
  assert.deepEqual(same, trace);
  const blocked = appendTrace(trace, { mode: "blocked", phase: { kind: "PRIVATE_PHASE" } });
  assert.equal(blocked.at(-1).mode, "blocked");
  assert.equal(blocked.at(-1).phase, null);
  assert.doesNotMatch(JSON.stringify(blocked), /PRIVATE/);
});

test("export reconstructs a fixed field whitelist and redacts old log text before download", () => {
  const logs = Array.from({ length: 162 }, (_, index) => ({ event: "事件 " + index }));
  logs.push({
    time: "2026-12-13T08:22:10.001Z", event: "异常 学号：2026198654321",
    detail: "请求 https://hooks.example.org/team/WEBHOOK_SECRET?key=PRIVATE_QUERY； /x?client=QUERY_LEAK  Authorization: Bearer OPAQUE_TOKEN",
    retry: 'server replied "Cookie": "COOKIE_HEADER"; USER_LINK',
    userAction: '学号 AB2468 token="TOKEN_VALUE" ID １２３４５６７８',
    course: "COURSE_OR_USER_NAME", episode: "EPISODE_OR_USER_NAME", webhookUrl: "RAW_WEBHOOK",
    cookie: "RAW_COOKIE", studentId: "RAW_ID", arbitrary: { accessToken: "NESTED_SECRET" },
    snapshot: { pathname: "/jjfz/play", title: "PRIVATE_NAME", dom: { player: true, cookie: true },
      trace: [{ mode: "blocked", phase: "watchdog", userName: "PRIVATE_NAME" }],
      media: { paused: true, currentTime: 3.14159, token: "MEDIA_SECRET" } }
  });
  const result = structuredClone(exportBundle({ logs, extensionVersion: "8.0.6",
    ua: "Chrome/144.0.0.0 platform XYZ_SERIAL", mutedPlayback: true, restEnabled: false,
    settings: { webhookUrl: "WEBHOOK_CONFIG" }, cookie: "TOP_COOKIE" }));
  assert.deepEqual(Object.keys(result).sort(), ["browser", "extensionVersion", "latestSnapshot", "logs", "settings"]);
  assert.equal(result.browser, "Chrome/144");
  assert.deepEqual(result.settings, { mutedPlayback: true, courseRest: false });
  assert.equal(result.logs.length, 160);
  assert.equal(result.logs[0].event, "事件 3");
  const last = result.logs.at(-1);
  assert.deepEqual(Object.keys(last).sort(), ["detail", "event", "retry", "snapshot", "time", "userAction"]);
  assert.equal(last.time, "2026-12-13T08:22:10.001Z");
  assert.deepEqual(result.latestSnapshot, last.snapshot);
  assert.equal(last.snapshot.media.currentTime, 3.14);
  assert.equal(last.snapshot.trace[0].phase, "watchdog");
  assert.doesNotMatch(JSON.stringify(result), /2026198654321|AB2468|１２３４５６７８|hooks\.example|PRIVATE|RAW_|NESTED_SECRET|OPAQUE_TOKEN|QUERY_LEAK|WEBHOOK|XYZ_SERIAL|TOKEN_VALUE|COOKIE_HEADER|USER_LINK|USER_NAME|MEDIA_SECRET/);
});
