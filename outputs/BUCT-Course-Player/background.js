"use strict";

importScripts("routes.js", "task-state.js", "diagnostics.js", "alerts.js");

const SESSION = "buctSession";
const JOURNAL = "buctJournal";
const CENTER_DRAFT = "buctV8CenterDraft";
const SCRIPT_FILES = ["selectors.js", "routes.js", "task-state.js", "diagnostics.js", "checkpoint.js", "platform.js", "progress.js", "watchdog.js", "content.js", "catalog.js", "center.js"];
const JOURNAL_LIMIT = 160;
const ORIGIN = "https://jjfz.buct.edu.cn";
const ICON_TITLE = "北化课程连续播放助手";
const HEALTH_ALARM = "buct-tab-health";
const DISCONNECTED = "登录已过期或已离开学习页面，请重新登录后恢复。";
let storageQueue = Promise.resolve();

function ownsRoute(current, route, tabId) {
  if (current?.tabId !== tabId) return false;
  if (route.type === "center") return current.center?.stage === route.stage;
  if (route.type === "catalog") {
    if (current.phase?.kind === "centerFilter" && !route.required && route.page === 1 &&
        route.lesson === current.catalog?.lesson && route.stage === current.catalog?.stage) return true;
    return current.catalog?.key === route.key && (current.catalog.page === route.page ||
      (current.phase?.kind === "catalogPage" && current.catalog.page === route.page + 1));
  }
  return current.course === route.course;
}

function scopeForUpdate(current, route, message) {
  let catalog = current?.catalog ?? null;
  let course = current?.course ?? null;
  let center = current?.center ?? null;
  if (message.type === "start") {
    if (route.type === "center") return { center: { stage: route.stage, url: route.url, target: null }, catalog: null, course: null };
    return route.type === "catalog"
      ? { center: null, catalog: { ...route, done: [], target: null }, course: null }
      : { center: null, catalog: null, course: route.course };
  }
  if (message.state.mode !== "running") return { center, catalog, course };
  const phase = message.state.phase;
  if (route.type === "center" && phase?.kind === "centerReady") {
    let deferred = phase.resetReview ? [] : center?.deferred ?? [];
    if (phase.deferLesson && phase.deferLesson === center?.target?.lesson && buctTaskState.catalogHasSkips(current)) {
      deferred = [...new Set([...deferred, phase.deferLesson])];
    }
    return { center: { ...center, deferred, target: null }, catalog: null, course: null };
  }
  if (route.type === "center" && phase?.kind === "centerOpen") {
    const target = buctRoutes.read(phase.href);
    if (target?.type !== "catalog" || target.stage !== route.stage || target.page !== 1 || target.required ||
        !Number.isSafeInteger(phase.required) || phase.required < 1 || typeof phase.name !== "string") {
      throw new Error("开始学习入口或必读课件数量无效。");
    }
    center = { ...center, target: { lesson: target.lesson, required: phase.required, name: phase.name } };
    return { center, catalog: { ...target, done: [], target: null }, course: null };
  }
  if (route.type === "catalog" && phase?.kind === "centerFilter") {
    const target = buctRoutes.read(phase.href);
    if (!center || center.target?.lesson !== route.lesson || route.required || target?.type !== "catalog" ||
        target.lesson !== route.lesson || target.stage !== route.stage || target.required !== "1" || target.page !== 1) {
      throw new Error("必修筛选链接与当前课程不符。");
    }
    return { center, catalog: { ...catalog, ...target }, course: null };
  }
  if (route.type === "catalog" && phase?.kind === "centerReturn") {
    if (center?.target?.lesson !== route.lesson || route.required !== "1") throw new Error("必修课程与课程中心任务不符。");
    course = null;
  }
  if (!catalog) return { center, catalog, course };
  if (route.type === "catalog" && phase?.kind === "catalogOpen") {
    const target = buctRoutes.read(phase.href);
    if (target?.type !== "player" || target.kind !== "video" || target.stage !== route.stage ||
        !Number.isSafeInteger(phase.lectures) || phase.lectures < 1 || typeof phase.name !== "string") {
      throw new Error("课程链接与当前目录不一致。");
    }
    catalog = { ...catalog, target: { course: target.course, name: phase.name, lectures: phase.lectures } };
    course = target.course;
  } else if (route.type === "catalog" && phase?.kind === "catalogPage") {
    const target = buctRoutes.read(phase.href);
    if (target?.type !== "catalog" || target.key !== route.key || target.page !== route.page + 1) {
      throw new Error("分页链接超出了当前目录。");
    }
    catalog = { ...catalog, page: target.page, url: target.url, target: null };
    course = null;
  } else if (route.type === "player" && phase?.kind === "catalogReturn") {
    if (catalog.target?.course !== route.course) throw new Error("已结束的课程不属于当前目录任务。");
    if (!catalog.done.includes(course)) catalog = { ...catalog, done: [...catalog.done, course] };
  } else if (route.type === "catalog" && phase?.kind === "catalogReady") {
    catalog = { ...catalog, page: route.page, url: route.url, target: null };
    course = null;
  }
  return { center, catalog, course };
}

function serialize(operation) {
  const result = storageQueue.then(operation);
  storageQueue = result.catch(() => {});
  return result;
}

function journalLine(entry, trace) {
  const line = {
    time: new Date().toISOString(),
    event: entry.event.slice(0, 80),
    module: String(entry.module ?? "").slice(0, 80),
    state: String(entry.state ?? "").slice(0, 80),
    retry: entry.retry ?? null,
    userAction: entry.userAction ?? null,
    course: String(entry.course ?? "").slice(0, 160),
    episode: String(entry.episode ?? "").slice(0, 120),
    detail: String(entry.detail ?? "").slice(0, 240)
  };
  const snapshot = buctDiagnostics.snapshot(entry.snapshot, trace);
  if (snapshot) line.snapshot = snapshot;
  return line;
}

async function journalEntry(entry, trace, extraEntry) {
  const entries = [entry, extraEntry].filter((item) => typeof item?.event === "string" && item.event);
  if (!entries.length) return {};
  const current = (await chrome.storage.local.get(JOURNAL))[JOURNAL] ?? [];
  return { [JOURNAL]: [...current.slice(-(JOURNAL_LIMIT - entries.length)), ...entries.map((item) => journalLine(item, trace))] };
}

function alertFailure(event, detail) {
  return serialize(async () => {
    await chrome.storage.local.set(await journalEntry({ event, module: "任务告警", detail }));
  });
}

function notifyTransition(kind, state) {
  const instance = kind === "hidden" ? state.hiddenSince : state.revision;
  void Promise.resolve().then(() => buctAlerts.desktop(kind, `buct-${state.tabId}-${kind}-${instance}`))
    .catch(() => alertFailure("桌面通知未发送", "Chrome 未能创建通知。")).catch(console.warn);
  void (async () => {
    const key = buctAlerts.webhookKey;
    const target = buctAlerts.endpoint((await chrome.storage.local.get(key))[key]);
    if (!target) return;
    const allowed = await chrome.permissions.contains({ origins: [target.permission] });
    if ((await chrome.storage.local.get(key))[key] !== target.url) return;
    const error = allowed ? await buctAlerts.postWebhook(target, kind) : "Webhook 站点未获授权。";
    if (error) await alertFailure("Webhook 告警未发送", error);
  })().catch(() => alertFailure("Webhook 告警未发送", "Webhook 检查或发送失败。")).catch(console.warn);
}

function maybeNotifyHidden(tabId) {
  void serialize(async () => {
    const current = (await chrome.storage.local.get(SESSION))[SESSION];
    if (current?.tabId !== tabId || !buctTaskState.hiddenWarning(current) || current.hiddenAlertedAt === current.hiddenSince) return;
    await chrome.storage.local.set({ [SESSION]: { ...current, hiddenAlertedAt: current.hiddenSince } });
    notifyTransition("hidden", current);
  }).catch(console.warn);
}

async function setBadge(tabId, state) {
  const badges = {
    running: ["▶", "#176d4e", "连续播放已启动"],
    paused: ["Ⅱ", "#5a6478", "已手动暂停"],
    blocked: ["!", "#a33421", state?.error],
    finished: ["✓", "#176d4e", "当前列表已完成"]
  };
  const [text, color, title] = badges[state?.mode] ?? ["", "#5a6478", ""];
  await Promise.allSettled([
    chrome.action.setBadgeText({ tabId, text }),
    chrome.action.setBadgeBackgroundColor({ tabId, color }),
    chrome.action.setTitle({ tabId, title: title ? ICON_TITLE + " · " + title : ICON_TITLE })
  ]);
}

async function progressRest(current, state, route, type) {
  if (type === "start" || ["finished", "stopped"].includes(state.mode)) return {};
  const phase = state.phase;
  const previous = current?.phase?.kind;
  const verifiedCenter = route.type === "center" && ["centerReturn", "centerVerify"].includes(previous) &&
    phase?.kind === "centerReady" && phase.verified === true && current.center?.target;
  const verifiedCatalog = route.type === "catalog" && !current?.center && previous === "catalogReturn" &&
    phase?.kind === "catalogReady" && current.catalog?.done.includes(current.catalog?.target?.course);
  if (current?.mode === "running" && state.mode === "running" && (verifiedCenter || verifiedCatalog)) {
    return buctTaskState.afterCourse(current, await readRestPreference(), phase.hasNext === true);
  }
  return { coursesSinceRest: current?.coursesSinceRest ?? 0, restUntil: buctTaskState.restUntil(current) };
}

async function updateSession(message, sender, route) {
  const { tab, documentId } = sender;
  const current = (await chrome.storage.local.get(SESSION))[SESSION];
  const owns = ownsRoute(current, route, tab.id);

  if (message.type === "attach") {
    const mute = route.type === "player" ? { mutedPlayback: await readMutePreference() } : {};
    if (!owns) {
      await setBadge(tab.id, null);
      const draft = route.type === "center" ? (await chrome.storage.local.get(CENTER_DRAFT))[CENTER_DRAFT] : null;
      return { state: null, draft: draft?.stage === route.stage ? draft : undefined, ...mute };
    }
    if (current.documentId !== documentId) {
      current.documentId = documentId;
      current.hiddenSince = message.hidden === true && current.mode === "running" ? current.hiddenSince ?? Date.now() : null;
      if (current.hiddenSince === null) current.hiddenAlertedAt = null;
      const journal = await journalEntry({
        event: "新文档已接入",
        module: "页面接入",
        state: current.mode + "/" + (current.phase?.kind ?? ""),
        detail: "已从本地读取任务阶段 · " + route.type
      });
      await chrome.storage.local.set({ [SESSION]: current, ...journal });
    }
    await setBadge(tab.id, current);
    return { state: current, ...mute };
  }
  if (message.type === "discardCenterDraft" && route.type === "center") {
    const draft = (await chrome.storage.local.get(CENTER_DRAFT))[CENTER_DRAFT];
    if (draft?.stage !== route.stage) return { error: "没有此课程中心的待恢复任务。" };
    await chrome.storage.local.remove(CENTER_DRAFT);
    return { discarded: true };
  }
  if (message.type === "visibility") {
    if (!owns || current.documentId !== documentId || current.mode !== "running" || typeof message.hidden !== "boolean") return {};
    const hiddenSince = message.hidden ? current.hiddenSince ?? Date.now() : null;
    if (current.hiddenSince !== hiddenSince) {
      await chrome.storage.local.set({ [SESSION]: { ...current, hiddenSince, hiddenAlertedAt: null } });
    }
    return {};
  }

  if (message.type === "start") {
    if (current?.mode === "running" && current.tabId !== tab.id) {
      return { error: "另一课程标签页正在运行。请先在该标签页暂停或停止。" };
    }
    if (buctTaskState.restUntil(current)) return { error: "当前任务正在休息。可跳过休息或停止任务。" };
  } else if (!owns || current.documentId !== documentId ||
             message.revision !== current.revision) {
    return { error: "页面或运行状态已变化，请重新打开操作面板。", state: owns ? current : null };
  }

  if (message.type === "record") {
    const journal = await journalEntry(message.entry, current.trace);
    if (journal[JOURNAL]) await chrome.storage.local.set(journal);
    return { recorded: true };
  }
  if (message.type === "skipRest") {
    if (current.mode !== "running" || route.type === "player") return { error: "当前课程页面没有可跳过的课间休息。" };
    if (!buctTaskState.restUntil(current)) return { state: current };
    const state = { ...current, restUntil: null, revision: current.revision + 1 };
    const journal = await journalEntry({ event: "用户跳过课间休息", module: "课间休息", state: "running" });
    await chrome.storage.local.set({ [SESSION]: state, ...journal });
    return { state };
  }
  if (message.type === "skipped") {
    const key = buctTaskState.pageKey(route);
    const count = message.count;
    if (!key || current.mode !== "running" || !Number.isSafeInteger(count) || count < 0) {
      return { error: "无法记录该页的跳过项。" };
    }
    const skippedPages = { ...current.skippedPages };
    if ((skippedPages[key] ?? 0) === count) return { state: current };
    if (count) skippedPages[key] = count;
    else delete skippedPages[key];
    const state = { ...current, skippedPages };
    const journal = await journalEntry({ event: "更新跳过项", module: "课程导航", detail: `本页跳过 ${count} 项待核对` });
    await chrome.storage.local.set({ [SESSION]: state, ...journal });
    return { state };
  }
  if (message.state?.mode === "running" && buctTaskState.restUntil(current)) {
    return { error: "正在课间休息。", state: current };
  }

  const state = {
    tabId: tab.id,
    documentId,
    ...scopeForUpdate(current, route, message),
    revision: (current?.revision ?? 0) + 1,
    skippedPages: (message.type === "start" || (route.type === "center" && message.state.phase?.resetReview))
      ? {} : current?.skippedPages ?? {},
    hiddenSince: message.state.mode === "running" && message.type !== "start" ? current?.hiddenSince ?? null : null,
    mode: message.state.mode,
    phase: message.state.phase,
    error: message.state.error
  };
  Object.assign(state, await progressRest(current, state, route, message.type));
  if (state.mode !== "running") state.restUntil = null;
  state.hiddenAlertedAt = state.hiddenSince !== null ? current?.hiddenAlertedAt ?? null : null;
  state.trace = buctDiagnostics.appendTrace(message.type === "start" ? undefined : current?.trace, state);
  const startedRest = state.restUntil && !buctTaskState.restUntil(current);
  const restEntry = startedRest ? { event: "已完成设定门数，开始课间休息", module: "课间休息", state: "running" } : null;
  await chrome.storage.local.set({ [SESSION]: state, ...(await journalEntry(message.entry, state.trace, restEntry)) });
  if (current?.mode !== state.mode && ["blocked", "finished"].includes(state.mode)) notifyTransition(state.mode, state);
  if (state.center && (["stopped", "finished"].includes(state.mode) || message.type === "start")) {
    await chrome.storage.local.remove(CENTER_DRAFT);
  }
  if (current && current.tabId !== tab.id) await setBadge(current.tabId, null);
  if (state.mode !== current?.mode || state.error !== current?.error || !owns) {
    await setBadge(tab.id, state);
  }
  if (state.mode !== current?.mode) await syncHealthAlarm(state.mode);
  return { state };
}

async function syncHealthAlarm(mode) {
  try {
    const existing = await chrome.alarms.get(HEALTH_ALARM);
    if (mode === "running" && !existing) await chrome.alarms.create(HEALTH_ALARM, { periodInMinutes: 1 });
    else if (mode !== "running" && existing) await chrome.alarms.clear(HEALTH_ALARM);
  } catch (error) {
    console.warn("课程巡检计划未更新", error);
  }
}

function finishedLoading(tab) {
  return tab.status === "complete" && !tab.pendingUrl && !tab.discarded && !tab.frozen;
}

function pageProbe(tabId) {
  return chrome.tabs.sendMessage(tabId, { type: "healthCheck" }, { frameId: 0 });
}

async function probeWithoutUrl(tabId) {
  try {
    const response = await pageProbe(tabId);
    if (response?.learningPage === true) return false;
    if (response?.learningPage === false) return true;
  } catch (error) {
    if (!/receiving end does not exist|no receiving end/i.test(error.message)) return false;
  }

  try {
    // This read only succeeds on sites that already allow the extension to inject.
    const [result] = await chrome.scripting.executeScript({ target: { tabId },
      func: (origin) => location.origin === origin ? location.href : null, args: [ORIGIN] });
    return result?.result === null || (typeof result?.result === "string" && !buctRoutes.read(result.result));
  } catch (error) {
    return /cannot access (?:contents|a chrome|this page)|must request permission|missing host permission/i.test(error.message);
  }
}

async function checkTrackedTab(tabId, periodic = false) {
  const current = (await chrome.storage.local.get(SESSION))[SESSION];
  if (current?.mode !== "running" || (tabId !== undefined && current.tabId !== tabId)) return;
  const tab = await chrome.tabs.get(current.tabId).catch(() => null);
  if (!tab) return;
  const route = buctRoutes.read(tab.url);
  if (route) {
    if (periodic && ownsRoute(current, route, current.tabId)) {
      maybeNotifyHidden(current.tabId);
      if (finishedLoading(tab)) await pageProbe(current.tabId).catch(() => {});
    }
    return;
  }
  if (!finishedLoading(tab)) return;
  if (!tab.url && !await probeWithoutUrl(current.tabId)) return;

  // Do not let a previous navigation or an in-flight probe overwrite a newer session.
  await serialize(async () => {
    const latest = (await chrome.storage.local.get(SESSION))[SESSION];
    if (latest?.mode !== "running" || latest.tabId !== current.tabId || latest.revision !== current.revision ||
        latest.documentId !== current.documentId) return;
    const finalTab = await chrome.tabs.get(current.tabId).catch(() => null);
    if (!finalTab || !finishedLoading(finalTab) || finalTab.url !== tab.url || buctRoutes.read(finalTab.url)) return;
    const blocked = { ...latest, mode: "blocked", error: DISCONNECTED, documentId: null, revision: latest.revision + 1 };
    blocked.trace = buctDiagnostics.appendTrace(latest.trace, blocked);
    const journal = await journalEntry({ event: "课程页面已断开", module: "页面接入", state: "blocked",
      detail: finalTab.url ? "绑定标签页已加载非学习页面" : "页面加载完毕，原课程脚本无响应且当前页面无法接入",
      userAction: DISCONNECTED, snapshot: { pathname: finalTab.url ? new URL(finalTab.url).pathname : null,
        hidden: Boolean(latest.hiddenSince), dialog: "unknown" } }, blocked.trace);
    await chrome.storage.local.set({ [SESSION]: blocked, ...journal });
    notifyTransition("blocked", blocked);
    await setBadge(current.tabId, blocked);
    await syncHealthAlarm(blocked.mode);
  });
}

async function readMutePreference() {
  const key = buctTaskState.mutedPreference;
  const stored = (await chrome.storage.local.get(key))[key];
  if (typeof stored === "boolean") return stored;
  await chrome.storage.local.set({ [key]: true });
  return true;
}

async function preferences() {
  const key = buctAlerts.webhookKey;
  return { mutedPlayback: await readMutePreference(), rest: await readRestPreference(),
    webhookUrl: (await chrome.storage.local.get(key))[key] ?? "" };
}

async function readRestPreference() {
  const key = buctTaskState.restPreference;
  return buctTaskState.restSettings((await chrome.storage.local.get(key))[key]);
}

async function setRestPreference(message) {
  const rest = buctTaskState.restSettings(message);
  if (rest.enabled !== message.enabled || rest.every !== message.every) return { error: "请输入 1 到 50 之间的整数门数。" };
  await chrome.storage.local.set({ [buctTaskState.restPreference]: rest });
  return { rest };
}

async function diagnosticsPackage() {
  const { [JOURNAL]: journal } = await chrome.storage.local.get(JOURNAL);
  return { bundle: buctDiagnostics.exportBundle({ logs: journal, extensionVersion: chrome.runtime.getManifest().version,
    ua: navigator.userAgent, mutedPlayback: await readMutePreference(), restEnabled: (await readRestPreference()).enabled }) };
}

async function setMutedPlayback(enabled) {
  if (typeof enabled !== "boolean") return { error: "无效的静音设置。" };
  await serialize(() => chrome.storage.local.set({ [buctTaskState.mutedPreference]: enabled }));
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (buctRoutes.read(tab?.url)?.type !== "player") return { mutedPlayback: enabled };
  const apply = () => chrome.tabs.sendMessage(tab.id, { type: "setMutedPlayback", enabled }, { frameId: 0 });
  try {
    const result = await apply().catch(async () => {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: SCRIPT_FILES });
      return apply();
    });
    return { mutedPlayback: enabled, applied: result?.applied === true };
  } catch {
    return { mutedPlayback: enabled, applied: false };
  }
}

async function setWebhook(value) {
  if (typeof value !== "string") return { error: "Webhook 地址无效。" };
  const target = buctAlerts.endpoint(value);
  if (value.trim() && !target) return { error: "请输入有效的 HTTPS Webhook 地址。" };
  if (target && !await chrome.permissions.contains({ origins: [target.permission] })) return { error: "Webhook 站点尚未授权。" };
  const key = buctAlerts.webhookKey;
  const previous = buctAlerts.endpoint((await chrome.storage.local.get(key))[key]);
  if (target) await chrome.storage.local.set({ [key]: target.url });
  else await chrome.storage.local.remove(key);
  if (previous && previous.permission !== target?.permission && previous.permission !== `${ORIGIN}/*`) {
    await chrome.permissions.remove({ origins: [previous.permission] }).catch(() => {});
  }
  return { webhookUrl: target?.url ?? "" };
}

async function usePlayerTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeTask = message.type === "inspect" ? (await chrome.storage.local.get(SESSION))[SESSION] : null;
  const hiddenWarning = buctTaskState.hiddenWarning(activeTask);
  if (hiddenWarning) maybeNotifyHidden(activeTask.tabId);
  if (hiddenWarning && activeTask.tabId !== tab?.id) {
    return { status: { mode: "running", ready: false, rates: [], remoteTask: true, hiddenWarning,
      skipped: buctTaskState.countSkipped(activeTask), detail: buctTaskState.hiddenAdvice } };
  }
  if (!tab?.url || !buctRoutes.read(tab.url)) {
    if (message.type === "inspect" && tab?.id !== undefined) {
      const current = (await chrome.storage.local.get(SESSION))[SESSION];
      if (current?.tabId === tab.id && current.mode === "blocked" && current.error === DISCONNECTED) {
        return { status: { mode: "blocked", disconnected: true, ready: false, rates: [], error: DISCONNECTED } };
      }
    }
    if (message.type === "inspect" && tab?.url && new URL(tab.url).origin === ORIGIN) {
      const path = new URL(tab.url).pathname;
      const unsupported = await serialize(async () => {
        const current = (await chrome.storage.local.get(SESSION))[SESSION];
        if (current?.mode !== "finished" || current.tabId !== tab.id) return false;
        if (current.unsupportedPath !== path) {
          const journal = await journalEntry({
            event: "离开已完成播放列表",
            module: "页面接入",
            state: "finished",
            detail: "后续页面：" + path,
            retry: "需要适配播放页"
          });
          await chrome.storage.local.set({ [SESSION]: { ...current, unsupportedPath: path }, ...journal });
        }
        return true;
      });
      if (unsupported) return { error: "上一播放列表已完成。当前页面未适配连播，请打开要观看的课程播放页。" };
    }
    return { error: "请先打开北化培训平台的课程中心、精品课程目录或播放页。" };
  }

  if (message.type === "inspect") {
    try {
      const response = await chrome.tabs.sendMessage(tab.id, message, { frameId: 0 });
      if (hiddenWarning && response?.status) {
        return { ...response, status: { ...response.status, hiddenWarning, detail: buctTaskState.hiddenAdvice } };
      }
      return response;
    } catch {
      // Chrome only injects a newly installed static script on subsequent loads.
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: SCRIPT_FILES });
    }
  }
  return chrome.tabs.sendMessage(tab.id, message, { frameId: 0 });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !message) return false;
  let result;
  if (sender.url === chrome.runtime.getURL("popup.html") &&
      ["inspect", "command", "journal", "preferences", "setMutedPlayback", "setWebhook", "setRestPreference", "diagnosticsPackage"].includes(message.type)) {
    result = message.type === "journal"
      ? chrome.storage.local.get(JOURNAL).then((values) => ({ journal: values[JOURNAL] ?? [] }))
      : message.type === "preferences" ? serialize(preferences)
      : message.type === "setMutedPlayback" ? setMutedPlayback(message.enabled)
      : message.type === "setWebhook" ? serialize(() => setWebhook(message.url))
      : message.type === "setRestPreference" ? serialize(() => setRestPreference(message))
      : message.type === "diagnosticsPackage" ? serialize(diagnosticsPackage)
      : usePlayerTab(message);
  } else if (sender.tab && sender.frameId === 0 && sender.documentId &&
             ["attach", "start", "save", "record", "discardCenterDraft", "visibility", "skipped", "skipRest"].includes(message.type)) {
    const route = buctRoutes.read(sender.url);
    if (!route) {
      respond({ error: "此页面不是已适配的北化学习页面。" });
      return false;
    }
    result = serialize(() => updateSession(message, sender, route));
  } else {
    return false;
  }
  result.then(respond, () => respond({ error: "暂时无法连接课程或读取运行状态。请重试。" }));
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void serialize(async () => {
    const current = (await chrome.storage.local.get(SESSION))[SESSION];
    if (current?.tabId === tabId) await releaseSession(current);
  }).catch(console.error);
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status === "complete" || (change.url && tab.status === "complete")) {
    void checkTrackedTab(tabId).catch(console.warn);
  }
});

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === HEALTH_ALARM) void checkTrackedTab(undefined, true).catch(console.warn);
});

void serialize(async () => {
  await chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }).catch(console.warn);
  const current = (await chrome.storage.local.get(SESSION))[SESSION];
  await syncHealthAlarm(current?.mode);
  await readMutePreference();
}).catch(console.warn);

// IDs are valid within a browser session. A page refresh or worker restart
// does not fire this event.
chrome.runtime.onStartup.addListener(() => {
  void serialize(async () => {
    const current = (await chrome.storage.local.get(SESSION))[SESSION];
    await releaseSession(current);
  }).catch(console.error);
});

async function releaseSession(current) {
  if (current?.center && ["running", "paused", "blocked"].includes(current.mode)) {
    await chrome.storage.local.set({ [CENTER_DRAFT]: { version: 1, stage: current.center.stage,
      name: current.center.target?.name, lesson: current.center.target?.lesson, material: current.catalog?.target?.course,
      phase: current.phase?.kind, savedAt: new Date().toISOString() } });
  }
  await chrome.storage.local.remove(SESSION);
  await syncHealthAlarm();
}
