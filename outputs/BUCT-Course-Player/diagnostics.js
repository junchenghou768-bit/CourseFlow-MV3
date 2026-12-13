"use strict";

globalThis.buctDiagnostics = (() => {
  const titles = Object.freeze({
    "/jjfz/lesson": "课程中心", "/jjfz/lesson/": "课程中心", "/jjfz/lesson/video": "精品课程",
    "/jjfz/play": "视频播放页", "/jjfz/login": "登录页"
  });
  const modes = new Set(["idle", "running", "paused", "stopped", "blocked", "finished"]);
  const phases = new Set(["ready", "playing", "switch", "ending", "ack", "checkpoint", "checkpointAuto", "manualPlay",
    "siteDialog", "watchdog", "catalogOpen", "catalogPage", "catalogReady", "catalogReturn", "centerOpen",
    "centerReady", "centerFilter", "centerVerify", "centerReturn"]);
  const steps = new Set(["dismiss", "verify", "restart", "reload"]);
  const dialogs = new Set(["none", "finish", "resume", "checkpoint", "blocked", "unknown"]);
  const domKeys = ["center", "catalog", "heading", "cards", "player", "playlist", "playControl", "video"];

  function normalizeStep(step) {
    return { mode: modes.has(step?.mode) ? step.mode : "unknown",
      phase: phases.has(step?.phase) ? step.phase : null,
      step: steps.has(step?.step) ? step.step : null };
  }

  function appendTrace(trace, state) {
    const entries = Array.isArray(trace) ? trace.slice(-5).map(normalizeStep) : [];
    const next = normalizeStep({ mode: state.mode, phase: state.phase?.kind, step: state.phase?.step });
    const last = entries.at(-1);
    if (last?.mode === next.mode && last.phase === next.phase && last.step === next.step) return entries;
    return [...entries.slice(-4), next];
  }

  function snapshot(raw, trace = []) {
    if (!raw || typeof raw !== "object") return undefined;
    const pathname = typeof raw.pathname === "string" && Object.hasOwn(titles, raw.pathname) ? raw.pathname : null;
    const title = titles[pathname] ?? "其他页面";
    // Page titles may end in a profile name. Store only the known page title prefix.
    const media = raw.media;
    const boundedInteger = (value, max) => Number.isInteger(value) && value >= 0 && value <= max ? value : null;
    return {
      pathname, title,
      hidden: typeof raw.hidden === "boolean" ? raw.hidden : null,
      dialog: dialogs.has(raw.dialog) ? raw.dialog : "unknown",
      dom: Object.fromEntries(domKeys.filter((key) => typeof raw.dom?.[key] === "boolean").map((key) => [key, raw.dom[key]])),
      media: media && typeof media === "object" ? {
        paused: typeof media.paused === "boolean" ? media.paused : null,
        readyState: boundedInteger(media.readyState, 4),
        networkState: boundedInteger(media.networkState, 3),
        currentTime: Number.isFinite(media.currentTime) && media.currentTime >= 0 && media.currentTime < 1e8
          ? Number(media.currentTime.toFixed(2)) : null
      } : null,
      trace: Array.isArray(trace) ? trace.slice(-5).map(normalizeStep) : []
    };
  }

  function redact(value) {
    if (typeof value !== "string") return "";
    return value
      .replace(/\b(?:set-cookie|cookies?)["']?\s*[:=：][^\r\n]*/gi, "[已移除凭据]")
      .replace(/\b(?:https?:\/\/|https?%3a%2f%2f|www\.)[^\s<>"'，。；、）】]+/gi, "[链接]")
      .replace(/\?[^\s<>"'，。；、）】]+=[^\s<>"'，。；、）】]*/g, "[查询参数]")
      .replace(/\b(?:bearer|basic)\s+[\w.\-~+/=]+/gi, "[已移除凭据]")
      .replace(/(?:\b(?:[\w-]*token|authorization|api[_-]?key|secret|session[_-]?id|student[_-]?id|user[_-]?id)|学号|姓名)\s*["']?\s*[:=：]\s*(?:"[^"]*"|'[^']*'|[^\s,;，。；、）】]+)/gi, "[已脱敏]")
      .replace(/\b(?:access[_ -]?token|refresh[_ -]?token|token)\s+[\w.\-~+/=]{8,}/gi, "[已脱敏]")
      .replace(/(?:学号|student[ -]?id)\s+[\p{L}\p{Nd}._-]+/giu, "[已脱敏]")
      .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, "[已移除凭据]")
      .replace(/\p{Nd}{7,}/gu, "[已脱敏]")
      .slice(0, 240);
  }

  function exportBundle({ logs, extensionVersion, ua, mutedPlayback, restEnabled }) {
    const browser = typeof ua === "string" ? ua.match(/\bChrome\/(\d{1,3})\.\d/) : null;
    const history = Array.isArray(logs) ? logs.filter((line) => line && typeof line.event === "string").slice(-160) : [];
    const entries = history.map((line) => {
      const entry = {};
      if (typeof line.time === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(line.time)) entry.time = line.time;
      for (const key of ["event", "module", "state", "retry", "userAction", "detail"]) {
        if (typeof line[key] === "string") entry[key] = redact(line[key]);
      }
      const safeSnapshot = snapshot(line.snapshot, line.snapshot?.trace);
      if (safeSnapshot) entry.snapshot = safeSnapshot;
      return entry;
    });
    return {
      extensionVersion: typeof extensionVersion === "string" && /^\d{1,4}(\.\d{1,4}){2,3}$/.test(extensionVersion)
        ? extensionVersion : "unknown",
      browser: browser ? "Chrome/" + browser[1] : "unknown",
      settings: { mutedPlayback: mutedPlayback === true, courseRest: restEnabled === true },
      latestSnapshot: entries.findLast((entry) => entry.snapshot)?.snapshot ?? null,
      logs: entries
    };
  }

  return Object.freeze({ appendTrace, snapshot, exportBundle });
})();
