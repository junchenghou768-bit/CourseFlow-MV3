"use strict";

globalThis.buctDiagnostics = (() => {
  const titles = Object.freeze({
    "/jjfz/lesson": "课程中心", "/jjfz/lesson/": "课程中心", "/jjfz/lesson/video": "精品课程",
    "/jjfz/play": "视频播放页", "/jjfz/login": "登录页"
  });
  const phases = new Set(["ready", "playing", "switch", "ending", "ack", "checkpoint", "checkpointAuto", "manualPlay",
    "siteDialog", "watchdog", "catalogOpen", "catalogPage", "catalogReady", "catalogReturn", "centerOpen",
    "centerReady", "centerFilter", "centerVerify", "centerReturn"]);
  return globalThis.courseFlowDiagnostics.create({ titles, phases });
})();
