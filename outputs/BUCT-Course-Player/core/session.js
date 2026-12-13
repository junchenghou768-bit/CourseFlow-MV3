"use strict";

globalThis.courseFlowSession = Object.freeze({ start });

function start({ adapter, diagnostics, alerts, task, scriptFiles, additionalAdapters = [], fallback, access }) {
  const { session: SESSION, journal: JOURNAL, draft: DRAFT } = adapter.storage;
  const { origin: ORIGIN, title: ICON_TITLE, healthAlarm: HEALTH_ALARM } = adapter;
  const DISCONNECTED = "登录已过期或已离开学习页面，请重新登录后恢复。";
  const JOURNAL_LIMIT = 160;
  let storageQueue = Promise.resolve();

  const primary = { adapter, diagnostics, scriptFiles };
  const dedicated = [primary, ...additionalAdapters];
  const dedicatedHosts = new Set(dedicated.map((binding) => new URL(binding.adapter.origin).hostname));

  function bindingOf(current) {
    if (!current) return null;
    if (current.adapterId === undefined && adapter.acceptsLegacySessions) return primary;
    return dedicated.find((binding) => binding.adapter.id === current.adapterId) ??
      (fallback && current.adapterId === fallback.adapter.id ? fallback : null);
  }

  function ownsRoute(current, page, tabId) {
    return bindingOf(current)?.adapter === page.adapter && current.tabId === tabId &&
      page.adapter.navigation.ownsScope(current, page.route);
  }

  async function resolvePage(address) {
    for (const binding of dedicated) {
      const route = binding.adapter.readRoute(address);
      if (route) return { ...binding, route };
    }
    if (!fallback) return null;
    const site = learningCandidate(address);
    if (!await access.allows(site)) return null;
    return { ...fallback, route: { ...site, type: "generic" }, generic: true };
  }

  function learningCandidate(address) {
    const site = access?.candidate(address);
    return site && !dedicatedHosts.has(new URL(site.origin).hostname) ? site : null;
  }

  async function inject(tabId, page) {
    const target = { tabId };
    if (page.generic) {
      if (!await access.allows(page.route)) return false;
      // Bind the scripts to the checked document, even if the tab starts another navigation.
      const [probe] = await chrome.scripting.executeScript({ target,
        func: (expected) => location.href === expected, args: [page.route.href] });
      if (probe?.result !== true || !probe.documentId || !await access.allows(page.route)) return false;
      target.documentIds = [probe.documentId];
    }
    await chrome.scripting.executeScript({ target, files: page.scriptFiles });
    return true;
  }

  function serialize(operation) {
    const result = storageQueue.then(operation);
    storageQueue = result.catch(() => {});
    return result;
  }

  function journalLine(entry, trace, snapshotPolicy) {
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
    const snapshot = snapshotPolicy.snapshot(entry.snapshot, trace);
    if (snapshot) line.snapshot = snapshot;
    return line;
  }

  async function journalEntry(entry, trace, extraEntry, snapshotPolicy = diagnostics) {
    const entries = [entry, extraEntry].filter((item) => typeof item?.event === "string" && item.event);
    if (!entries.length) return {};
    const current = (await chrome.storage.local.get(JOURNAL))[JOURNAL] ?? [];
    return { [JOURNAL]: [...current.slice(-(JOURNAL_LIMIT - entries.length)),
      ...entries.map((item) => journalLine(item, trace, snapshotPolicy))] };
  }

  function alertFailure(event, detail) {
    return serialize(async () => {
      await chrome.storage.local.set(await journalEntry({ event, module: "任务告警", detail }));
    });
  }

  function notifyTransition(kind, state) {
    const owner = bindingOf(state)?.adapter ?? adapter;
    if (kind === "finished") kind = owner.finishedAlert ?? kind;
    const instance = kind === "hidden" ? state.hiddenSince : state.revision;
    void Promise.resolve().then(() => alerts.desktop(kind, `${owner.id}-${state.tabId}-${kind}-${instance}`, owner.title))
      .catch(() => alertFailure("桌面通知未发送", "Chrome 未能创建通知。")).catch(console.warn);
    void (async () => {
      const key = adapter.storage.webhook;
      const target = alerts.endpoint((await chrome.storage.local.get(key))[key]);
      if (!target || await access?.webhookRevoked()) return;
      const allowed = await chrome.permissions.contains({ origins: [target.permission] });
      if ((await chrome.storage.local.get(key))[key] !== target.url || await access?.webhookRevoked()) return;
      const error = allowed ? await alerts.postWebhook(target, kind) : "Webhook 站点未获授权。";
      if (error) await alertFailure("Webhook 告警未发送", error);
    })().catch(() => alertFailure("Webhook 告警未发送", "Webhook 检查或发送失败。")).catch(console.warn);
  }

  function maybeNotifyHidden(tabId) {
    void serialize(async () => {
      const current = (await chrome.storage.local.get(SESSION))[SESSION];
      if (!bindingOf(current) || current.tabId !== tabId || !task.hiddenWarning(current) || current.hiddenAlertedAt === current.hiddenSince) return;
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

  async function progressRest(current, state, page, type) {
    if (type === "start" || ["finished", "stopped"].includes(state.mode)) return {};
    if (bindingOf(current)?.adapter === page.adapter && current.mode === "running" && state.mode === "running") {
      const hasNext = page.adapter.navigation.completedCourse(current, state, page.route);
      if (typeof hasNext === "boolean") return task.afterCourse(current, await readRestPreference(), hasNext);
    }
    return { coursesSinceRest: current?.coursesSinceRest ?? 0, restUntil: task.restUntil(current) };
  }

  async function updateSession(message, sender, page) {
    const { tab, documentId } = sender;
    const { route, adapter: owner, diagnostics: snapshotPolicy } = page;
    const { navigation } = owner;
    const current = (await chrome.storage.local.get(SESSION))[SESSION];
    const owns = ownsRoute(current, page, tab.id);
    const sameAdapter = bindingOf(current)?.adapter === owner;

    if (message.type === "attach") {
      const mute = owner.supportsMute(route) ? { mutedPlayback: await readMutePreference() } : {};
      if (!owns) {
        await setBadge(tab.id, null);
        const draft = owner.getDraft((await chrome.storage.local.get(DRAFT))[DRAFT], route);
        return { state: null, draft, ...mute };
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
    if (owner.discardDraftMessage && message.type === owner.discardDraftMessage) {
      const draft = (await chrome.storage.local.get(DRAFT))[DRAFT];
      if (!owner.getDraft(draft, route)) return { error: "没有此页面的待恢复任务。" };
      await chrome.storage.local.remove(DRAFT);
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
      if (current?.mode === "running" && (current.tabId !== tab.id || !sameAdapter)) {
        return { error: "另一课程标签页正在运行。请先在该标签页暂停或停止。" };
      }
      if (["paused", "blocked"].includes(current?.mode) && !sameAdapter) {
        return { error: "另一站点仍有未结束的任务。请先返回原页面停止该任务。" };
      }
      if (sameAdapter && task.restUntil(current)) return { error: "当前任务正在休息。可跳过休息或停止任务。" };
    } else if (!owns || current.documentId !== documentId ||
               message.revision !== current.revision) {
      return { error: "页面或运行状态已变化，请重新打开操作面板。", state: owns ? current : null };
    }

    if (message.type === "authorizeMedia") return { allowed: Boolean(page.generic && current.mode === "running") };
    if (message.type === "record") {
      const journal = await journalEntry(message.entry, current.trace, undefined, snapshotPolicy);
      if (journal[JOURNAL]) await chrome.storage.local.set(journal);
      return { recorded: true };
    }
    if (message.type === "skipRest") {
      if (current.mode !== "running" || !owner.supportsBreakSkip(route)) return { error: "当前课程页面没有可跳过的课间休息。" };
      if (!task.restUntil(current)) return { state: current };
      const state = { ...current, restUntil: null, revision: current.revision + 1 };
      const journal = await journalEntry({ event: "用户跳过课间休息", module: "课间休息", state: "running" });
      await chrome.storage.local.set({ [SESSION]: state, ...journal });
      return { state };
    }
    if (message.type === "skipped") {
      const key = navigation.pageKey(route);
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
    if (message.state?.mode === "running" && task.restUntil(current)) {
      return { error: "正在课间休息。", state: current };
    }

    const state = {
      ...navigation.scopeForUpdate(sameAdapter ? current : null, route, message),
      tabId: tab.id,
      documentId,
      adapterId: owner.id,
      revision: (current?.revision ?? 0) + 1,
      skippedPages: (message.type === "start" || owner.resetSkips(message, route))
        ? {} : current?.skippedPages ?? {},
      hiddenSince: message.state.mode === "running" && message.type !== "start" ? current?.hiddenSince ?? null : null,
      mode: message.state.mode,
      phase: message.state.phase,
      error: message.state.error
    };
    Object.assign(state, await progressRest(current, state, page, message.type));
    if (state.mode !== "running") state.restUntil = null;
    state.hiddenAlertedAt = state.hiddenSince !== null ? current?.hiddenAlertedAt ?? null : null;
    state.trace = snapshotPolicy.appendTrace(message.type === "start" ? undefined : current?.trace, state);
    const startedRest = state.restUntil && !task.restUntil(current);
    const restEntry = startedRest ? { event: "已完成设定门数，开始课间休息", module: "课间休息", state: "running" } : null;
    await chrome.storage.local.set({ [SESSION]: state, ...(await journalEntry(message.entry, state.trace, restEntry, snapshotPolicy)) });
    if (current?.mode !== state.mode && ["blocked", "finished"].includes(state.mode)) notifyTransition(state.mode, state);
    if (owner.clearDraft(state, message.type)) {
      await chrome.storage.local.remove(DRAFT);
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

  async function probeWithoutUrl(tabId, owner) {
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
        func: (origin) => location.origin === origin ? location.href : null, args: [owner.origin] });
      return result?.result === null || (typeof result?.result === "string" && !owner.readRoute(result.result));
    } catch (error) {
      return /cannot access (?:contents|a chrome|this page)|must request permission|missing host permission/i.test(error.message);
    }
  }

  async function checkTrackedTab(tabId, periodic = false) {
    const current = (await chrome.storage.local.get(SESSION))[SESSION];
    const binding = bindingOf(current);
    if (!binding || current.mode !== "running" || (tabId !== undefined && current.tabId !== tabId)) return;
    const tab = await chrome.tabs.get(current.tabId).catch(() => null);
    if (!tab) return;
    const page = await resolvePage(tab.url);
    if (page && page.adapter === binding.adapter && (!page.generic || ownsRoute(current, page, tab.id))) {
      if (page.generic && finishedLoading(tab)) {
        // The generic scripts are injected only into the tracked document after a reload.
        try {
          await pageProbe(tab.id);
        } catch {
          if (!await inject(tab.id, page).catch(() => false) && current.phase?.step === "reload") {
            await blockAfterNavigation(current, tab, "网页刷新后无法连接到播放器。请检查网络和站点权限。", true);
          }
        }
      }
      if (periodic && ownsRoute(current, page, current.tabId)) {
        maybeNotifyHidden(current.tabId);
        if (!page.generic && finishedLoading(tab)) await pageProbe(current.tabId).catch(() => {});
      }
      return;
    }
    if (!finishedLoading(tab)) return;
    if (binding !== fallback && !tab.url && !await probeWithoutUrl(current.tabId, binding.adapter)) return;
    await blockAfterNavigation(current, tab, binding === fallback
      ? "已离开原播放页或站点权限已撤销。回到原播放页后重试。" : DISCONNECTED);
  }

  async function blockAfterNavigation(current, tab, reason, reloadFailed = false) {
    // Do not let a previous navigation or an in-flight probe overwrite a newer session.
    await serialize(async () => {
      const latest = (await chrome.storage.local.get(SESSION))[SESSION];
      if (!bindingOf(latest) || latest.mode !== "running" || latest.tabId !== current.tabId || latest.revision !== current.revision ||
          latest.documentId !== current.documentId) return;
      const finalTab = await chrome.tabs.get(current.tabId).catch(() => null);
      if (!finalTab || !finishedLoading(finalTab) || finalTab.url !== tab.url) return;
      const page = await resolvePage(finalTab.url);
      if (!reloadFailed && page && (page.generic ? ownsRoute(latest, page, current.tabId) :
        page.adapter === bindingOf(latest)?.adapter)) return;
      await detach(latest, "blocked", reason,
        finalTab.url ? new URL(finalTab.url).pathname : null,
        finalTab.url ? "绑定标签页的播放器已无法连接" : "页面加载完毕，原课程脚本无响应且当前页面无法接入");
    });
  }

  async function detach(current, mode, reason, pathname, detail = reason) {
    const policy = bindingOf(current)?.diagnostics ?? diagnostics;
    const state = { ...current, mode, error: reason, documentId: null, revision: current.revision + 1 };
    state.trace = policy.appendTrace(current.trace, state);
    const journal = await journalEntry({ event: "课程页面已断开", module: "页面接入", state: mode, detail,
      userAction: reason, snapshot: { pathname, hidden: Boolean(current.hiddenSince), dialog: "unknown" } },
    state.trace, undefined, policy);
    await chrome.storage.local.set({ [SESSION]: state, ...journal });
    if (mode === "blocked" && current.mode !== "blocked") notifyTransition("blocked", state);
    if (current.documentId && bindingOf(current) === fallback) {
      void chrome.tabs.sendMessage(current.tabId, { type: "genericDetached" }, { documentId: current.documentId }).catch(() => {});
    }
    await setBadge(current.tabId, state);
    await syncHealthAlarm(mode);
  }

  async function readMutePreference() {
    const key = adapter.storage.mute;
    const stored = (await chrome.storage.local.get(key))[key];
    if (typeof stored === "boolean") return stored;
    await chrome.storage.local.set({ [key]: true });
    return true;
  }

  async function preferences() {
    const key = adapter.storage.webhook;
    return { mutedPlayback: await readMutePreference(), rest: await readRestPreference(),
      webhookUrl: (await chrome.storage.local.get(key))[key] ?? "" };
  }

  async function readRestPreference() {
    const key = adapter.storage.rest;
    return task.restSettings((await chrome.storage.local.get(key))[key]);
  }

  async function setRestPreference(message) {
    const rest = task.restSettings(message);
    if (rest.enabled !== message.enabled || rest.every !== message.every) return { error: "请输入 1 到 50 之间的整数门数。" };
    await chrome.storage.local.set({ [adapter.storage.rest]: rest });
    return { rest };
  }

  async function diagnosticsPackage() {
    const { [JOURNAL]: journal } = await chrome.storage.local.get(JOURNAL);
    return { bundle: diagnostics.exportBundle({ logs: journal, extensionVersion: chrome.runtime.getManifest().version,
      ua: navigator.userAgent, mutedPlayback: await readMutePreference(), restEnabled: (await readRestPreference()).enabled }) };
  }

  async function setMutedPlayback(enabled) {
    if (typeof enabled !== "boolean") return { error: "无效的静音设置。" };
    await serialize(() => chrome.storage.local.set({ [adapter.storage.mute]: enabled }));
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const page = await resolvePage(tab?.url);
    if (!page?.adapter.supportsMute(page.route)) return { mutedPlayback: enabled };
    const apply = () => chrome.tabs.sendMessage(tab.id, { type: "setMutedPlayback", enabled }, { frameId: 0 });
    try {
      const result = await apply().catch(async () => {
        if (!await inject(tab.id, page)) return null;
        return apply();
      });
      return { mutedPlayback: enabled, applied: result?.applied === true };
    } catch {
      return { mutedPlayback: enabled, applied: false };
    }
  }

  async function setWebhook(value) {
    if (typeof value !== "string") return { error: "Webhook 地址无效。" };
    const target = alerts.endpoint(value);
    if (value.trim() && !target) return { error: "请输入有效的 HTTPS Webhook 地址。" };
    if (target && !await chrome.permissions.contains({ origins: [target.permission] })) return { error: "Webhook 站点尚未授权。" };
    const key = adapter.storage.webhook;
    const previous = alerts.endpoint((await chrome.storage.local.get(key))[key]);
    if (target) await chrome.storage.local.set({ [key]: target.url });
    else await chrome.storage.local.remove(key);
    if (access) await chrome.storage.local.remove(access.webhookRevokedKey);
    if (previous && previous.permission !== target?.permission && previous.permission !== `${ORIGIN}/*`) {
      if (access) await access.removeIfUnused(previous.permission, target);
      else await chrome.permissions.remove({ origins: [previous.permission] }).catch(() => {});
    }
    return { webhookUrl: target?.url ?? "" };
  }

  async function setLearningSite(message) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const site = learningCandidate(tab?.url);
    if (!site || adapter.readRoute(tab.url) || site.origin !== message.origin || tab.id !== message.tabId ||
        typeof message.enabled !== "boolean") return { error: "课程页面已切换，请重新打开扩展面板。" };
    if (!await access.setLearning(site, message.enabled)) return { error: "请先在 Chrome 权限提示中允许此站点。" };
    if (!message.enabled) {
      const current = (await chrome.storage.local.get(SESSION))[SESSION];
      if (bindingOf(current) === fallback && current?.siteOrigin === site.origin &&
          ["running", "paused", "blocked"].includes(current.mode)) {
        await detach(current, "stopped", "已关闭此站点的通用模式。");
      }
      const webhook = await access.webhookRevoked() ? null :
        alerts.endpoint((await chrome.storage.local.get(adapter.storage.webhook))[adapter.storage.webhook]);
      await access.removeIfUnused(site.permission, webhook);
    }
    return { enabled: message.enabled };
  }

  chrome.permissions.onRemoved?.addListener(() => {
    if (!access) return;
    void serialize(async () => {
      const webhook = alerts.endpoint((await chrome.storage.local.get(adapter.storage.webhook))[adapter.storage.webhook]);
      if (webhook && !await access.granted(webhook.permission)) {
        await chrome.storage.local.set({ [access.webhookRevokedKey]: true });
      }
      await access.prune();
      const current = (await chrome.storage.local.get(SESSION))[SESSION];
      if (bindingOf(current) === fallback && current?.mode === "running" &&
          !await access.allows(access.candidate(current.siteOrigin))) {
        await detach(current, "blocked", "通用模式的站点权限已撤销。");
      }
    }).catch(console.warn);
  });

  async function usePlayerTab(message) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const activeTask = message.type === "inspect" || message.action === "stop"
      ? (await chrome.storage.local.get(SESSION))[SESSION] : null;
    const hiddenWarning = bindingOf(activeTask) && task.hiddenWarning(activeTask);
    const page = await resolvePage(tab?.url);
    const site = learningCandidate(tab?.url);
    const learningSite = site ? { origin: site.origin, permission: site.permission, tabId: tab.id, enabled: Boolean(page?.generic) } : undefined;
    const withLearningSite = (response) => learningSite ? { ...response, learningSite } : response;
    const detachedGeneric = Boolean(fallback && bindingOf(activeTask) === fallback &&
      activeTask.tabId === tab?.id && ["blocked", "paused"].includes(activeTask.mode) &&
      (!page || !ownsRoute(activeTask, page, tab.id)));
    if (detachedGeneric) {
      if (message.action === "stop") {
        await serialize(async () => {
          const latest = (await chrome.storage.local.get(SESSION))[SESSION];
          if (bindingOf(latest) === fallback && latest.tabId === tab.id && latest.revision === activeTask.revision) {
            await detach(latest, "stopped", "用户停止通用模式任务。");
          }
        });
        return withLearningSite({ status: { mode: "stopped", view: "generic", ready: false, rates: [] } });
      }
      return withLearningSite({ status: { mode: "blocked", view: "generic", disconnected: true,
        canStop: true, ready: false, rates: [], error: activeTask.error || "回到原播放页后重试。" } });
    }
    if (hiddenWarning) maybeNotifyHidden(activeTask.tabId);
    if (hiddenWarning && activeTask.tabId !== tab?.id) {
      return withLearningSite({ status: { mode: "running", ready: false, rates: [], remoteTask: true, hiddenWarning,
        skipped: task.countSkipped(activeTask), detail: task.hiddenAdvice } });
    }
    if (!page) {
      if (message.type === "inspect" && tab?.id !== undefined) {
        const current = (await chrome.storage.local.get(SESSION))[SESSION];
        if (bindingOf(current) && current.tabId === tab.id && current.mode === "blocked" &&
            (current.error === DISCONNECTED || bindingOf(current) === fallback)) {
          return withLearningSite({ status: { mode: "blocked", disconnected: true, ready: false, rates: [], error: current.error } });
        }
      }
      if (message.type === "inspect" && tab?.url && new URL(tab.url).origin === ORIGIN) {
        const path = new URL(tab.url).pathname;
        const unsupported = await serialize(async () => {
          const current = (await chrome.storage.local.get(SESSION))[SESSION];
          if (bindingOf(current) !== primary || current.mode !== "finished" || current.tabId !== tab.id) return false;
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
      return withLearningSite({ error: learningSite ? "先为当前站点启用通用模式。" : adapter.openLearningPage });
    }

    if (message.type === "inspect") {
      try {
        const response = await chrome.tabs.sendMessage(tab.id, message, { frameId: 0 });
        if (hiddenWarning && response?.status) {
          return withLearningSite({ ...response, status: { ...response.status, hiddenWarning, detail: task.hiddenAdvice } });
        }
        return withLearningSite(response);
      } catch {
        // Chrome only injects a newly installed static script on subsequent loads.
        if (!await inject(tab.id, page)) return withLearningSite({ error: "当前页面已切换。请重新打开扩展面板。" });
      }
    }
    return withLearningSite(await chrome.tabs.sendMessage(tab.id, message, { frameId: 0 }));
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !message) return false;
    let result;
    if (sender.url === chrome.runtime.getURL("popup.html") &&
        ["inspect", "command", "journal", "preferences", "setMutedPlayback", "setWebhook", "setRestPreference",
          "diagnosticsPackage", "setLearningSite"].includes(message.type)) {
      result = message.type === "journal"
        ? chrome.storage.local.get(JOURNAL).then((values) => ({ journal: values[JOURNAL] ?? [] }))
        : message.type === "preferences" ? serialize(preferences)
        : message.type === "setMutedPlayback" ? setMutedPlayback(message.enabled)
        : message.type === "setWebhook" ? serialize(() => setWebhook(message.url))
        : message.type === "setLearningSite" ? serialize(() => setLearningSite(message))
        : message.type === "setRestPreference" ? serialize(() => setRestPreference(message))
        : message.type === "diagnosticsPackage" ? serialize(diagnosticsPackage)
        : usePlayerTab(message);
    } else if (sender.tab && sender.frameId === 0 && sender.documentId &&
               (["attach", "start", "save", "record", "visibility", "skipped", "skipRest", "authorizeMedia"].includes(message.type) ||
                dedicated.some(({ adapter: owner }) => owner.discardDraftMessage && message.type === owner.discardDraftMessage))) {
      result = serialize(async () => {
        const page = await resolvePage(sender.url);
        if (!page || (page.generic && sender.tab.url && sender.tab.url !== sender.url)) {
          return { error: adapter.unsupportedRoute };
        }
        return updateSession(message, sender, page);
      });
    } else {
      return false;
    }
    result.then(respond, () => respond({ error: "暂时无法连接课程或读取运行状态。请重试。" }));
    return true;
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    void serialize(async () => {
      const current = (await chrome.storage.local.get(SESSION))[SESSION];
      if (bindingOf(current) && current.tabId === tabId) await releaseSession(current);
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
    await syncHealthAlarm(bindingOf(current) ? current.mode : undefined);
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
    const binding = bindingOf(current);
    if (current && !binding) return;
    const draft = binding?.adapter.navigation.createDraft(current);
    if (draft) await chrome.storage.local.set({ [DRAFT]: draft });
    await chrome.storage.local.remove(SESSION);
    await syncHealthAlarm();
  }
}
