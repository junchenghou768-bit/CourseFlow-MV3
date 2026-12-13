"use strict";

const element = (id) => document.getElementById(id);
const labels = {
  idle: "待启动",
  running: "运行中",
  paused: "已暂停",
  stopped: "已停止",
  blocked: "待处理",
  finished: "列表完成"
};
const controls = ["start", "pause", "resume", "stop"];
const actionButtons = [...controls, "retry", "skip-rest"];
let lastStatus;
let busy = false;
let pendingAction;
let timer;
let journal = [];
let learningSite;
let learningBusy = false;

function formatTime(value) {
  if (!Number.isFinite(value)) return "—";
  const seconds = Math.max(0, Math.floor(value));
  const hours = Math.floor(seconds / 3600);
  const minutes = String(Math.floor(seconds / 60) % 60).padStart(2, "0");
  const remainder = String(seconds % 60).padStart(2, "0");
  return (hours ? hours + ":" : "") + minutes + ":" + remainder;
}

function blockedGuidance(status) {
  const error = status.error ?? "";
  if (status.disconnected || /登录已过期|离开学习页面/.test(error)) {
    return ["课程页面已断开", "请重新登录并打开原来的课程页面，再点「一键重试」。"];
  }
  if (status.dialog === "blocked" || /需要本人|身份|验证码/.test(error)) {
    return ["网页需要你确认", "先在课程网页处理提示，再点「一键重试」。"];
  }
  if (status.view === "generic" && error) {
    return ["通用播放器待处理", error];
  }
  if (status.phase === "checkpoint" || /长视频提示|提示的继续按钮/.test(error)) {
    return ["长视频暂未续播", "请检查网页上的「继续」按钮。视频恢复后，再点「一键重试」。"];
  }
  if (status.phase === "ack" && status.dialog === "finish") {
    return ["播放结束通知仍在显示", "在网页点「确定」，再点「一键重试」。"];
  }
  if (status.phase === "manualPlay" || status.phase === "watchdog" || /播放器仍暂停|等待原生播放/.test(error)) {
    return ["播放器暂未播放", "检查网络并在网页点播放，画面开始播放后再点「一键重试」。"];
  }
  if (/已跳过|待人工核对/.test(error)) {
    return ["还有课件需要核对", "请核对面板显示的跳过项。处理后点「一键重试」。"];
  }
  if (/标记|绿点|绿.?圆点|更新必读/.test(error)) {
    return ["平台尚未确认完成", "请在网页确认完成标记已更新，再点「一键重试」。"];
  }
  return ["课程暂时停在当前页面", "请检查网页能否正常打开、是否有提示，再点「一键重试」。"];
}

function render(status, requestError) {
  if (status) lastStatus = status;
  const current = status || lastStatus;
  const mode = current?.mode;
  const centerPage = current?.view === "center";
  const catalogPage = current?.view === "catalog";
  const listPage = centerPage || catalogPage;
  const generic = current?.view === "generic";
  for (const id of ["playback-progress", "playback-rate", "playback-end", "playback-checkpoint"]) {
    element(id).hidden = listPage || (generic && id !== "playback-progress") || Boolean(current?.disconnected || current?.remoteTask);
  }
  const resting = mode === "running" && current?.restUntil > Date.now();
  element("mode-indicator").dataset.mode = resting ? "resting" : mode ?? "";
  element("mode").textContent = resting ? "休息中" : mode === "finished" && generic ? "视频已播完" : mode === "finished" && listPage
    ? (centerPage ? "必读课件完成" : "目录完成") : labels[mode] ?? "未连接";
  element("course-rest").hidden = !resting;
  element("rest-time").textContent = resting ? formatTime(Math.ceil((current.restUntil - Date.now()) / 1000)) : "—";
  element("course").textContent = current?.course || "课程播放页";
  element("episode").textContent = current?.episode || "—";
  element("course-facts").hidden = generic;
  element("completed-label").textContent = centerPage ? "必读课件已齐课程" : catalogPage ? "本页已完成课程" : "已完成分集";
  element("remaining-label").textContent = centerPage ? "必读课件待学课程" : catalogPage ? "本页待完成课程" : "剩余分集";
  element("completed").textContent = current?.completed ?? "—";
  element("remaining").textContent = current?.remaining ?? "—";
  const total = current?.completed + current?.remaining;
  const knownTotal = Number.isFinite(current?.completed) && Number.isFinite(current?.remaining) && total > 0;
  element("scope-progress-row").hidden = !knownTotal;
  element("scope-progress-label").textContent = listPage ? "本页课程完成进度" : "分集完成进度";
  element("scope-count").textContent = knownTotal ? current.completed + " / " + total : "";
  element("scope-progress").max = knownTotal ? total : 1;
  element("scope-progress").value = knownTotal ? current.completed : 0;
  element("skipped-row").hidden = !listPage && !current?.skipped;
  element("skipped").textContent = current?.skipped ?? 0;
  element("muted-status").hidden = !current?.mutedAutoplay;
  element("end-status").textContent = current?.endStatus ?? "—";
  element("checkpoint-status").textContent = current?.checkpointStatus ?? "—";
  element("time").textContent = formatTime(current?.time) + " / " + formatTime(current?.duration);
  element("progress").max = current?.duration || 1;
  element("progress").value = current?.time || 0;
  const rate = (value) => value + "×";
  element("rates").textContent = current
    ? (current.rates.length ? current.rates.map(rate).join("、") : "仅正常速度") +
      " · 当前 " + rate(current.rate)
    : "—";
  let detail = current?.mode === "running" || generic ? current?.detail : "";
  if (current?.dialog === "finish" && mode !== "running") detail = "已识别普通播放结束通知";
  else if (current?.dialog === "resume" && !current.catalogRun) detail = "请在网页选择原生续播";
  else if (current?.dialog === "blocked" && mode !== "blocked") detail = "网页有提示待您处理";
  if (current?.disconnected) detail = "回到原课程页面后点击恢复";
  else if (current && !current.ready) detail = "正在核对课程列表";
  if (current?.hiddenWarning) detail = current.detail;
  element("detail").textContent = detail || (centerPage ? current.detail : "") ||
    (mode === "finished" ? (catalogPage ? "当前目录已到最后一页" : "当前播放列表已全部完成") :
      (catalogPage && mode === "idle" ? "启动后按本目录顺序衔接课程" : ""));
  const recentError = mode !== "blocked" && current?.error && (mode === "paused"
    ? current.error : current.error.split("。")[0] + "。");
  element("error").textContent = requestError || (recentError ? "最近异常 · " + recentError : "");
  element("error").hidden = !element("error").textContent;
  element("connection").textContent = "版本 " + chrome.runtime.getManifest().version +
    (status && !status.disconnected && !status.remoteTask ? " · 后台与当前页面已响应" : " · 当前页面待连接");

  const connected = Boolean(status && !status.disconnected && !status.remoteTask && !busy && !requestError);
  const ready = connected && status.ready;
  const issue = element("issue");
  issue.hidden = mode !== "blocked";
  if (mode === "blocked") {
    const [reason, advice] = blockedGuidance(current);
    element("issue-reason").textContent = reason;
    element("issue-advice").textContent = advice;
  }
  element("retry").disabled = !ready || issue.hidden;
  element("skip-rest").disabled = !connected || !resting;
  element("start").disabled = !ready || !["idle", "stopped", "finished"].includes(mode);
  element("pause").disabled = !connected || mode !== "running";
  element("resume").disabled = !ready || mode !== "paused";
  element("stop").disabled = !(connected || (status?.canStop && !busy && !requestError)) ||
    !["running", "paused", "blocked"].includes(mode);
}

function renderLearning(site) {
  learningSite = site;
  element("learning-site").hidden = !site;
  element("learning-toggle").disabled = !site || learningBusy;
  element("learning-toggle").textContent = site?.enabled ? "关闭当前站点通用模式" : "为当前站点启用通用模式";
}

element("learning-toggle").addEventListener("click", async () => {
  const site = learningSite;
  if (!site || learningBusy) return;
  const note = element("learning-note");
  learningBusy = true;
  renderLearning(site);
  try {
    const enabled = !site.enabled;
    if (enabled && !await chrome.permissions.request({ origins: [site.permission] })) {
      note.textContent = "Chrome 未授予此站点访问权限。";
      return;
    }
    const response = await chrome.runtime.sendMessage({ type: "setLearningSite",
      origin: site.origin, tabId: site.tabId, enabled });
    note.textContent = response?.error ?? (enabled ? "已启用。点击「启动」播放当前页的视频。" : "已关闭此站点通用模式。");
  } catch {
    note.textContent = "未能更新当前站点授权。";
  } finally {
    learningBusy = false;
    renderLearning(learningSite);
    void request();
  }
});

async function request(action) {
  if (busy) {
    if (action && !pendingAction) {
      pendingAction = action;
      for (const id of actionButtons) element(id).disabled = true;
    }
    return;
  }
  busy = true;
  if (action) {
    for (const id of actionButtons) element(id).disabled = true;
  }
  clearTimeout(timer);
  let delay = 850;
  try {
    const message = action ? { type: "command", action } : { type: "inspect" };
    const result = await chrome.runtime.sendMessage(message);
    busy = false;
    render(result?.status, result?.error);
    renderLearning(result?.learningSite);
    if (result?.error) delay = 2800;
  } catch {
    busy = false;
    render(null, "等待课程页面连接。");
    renderLearning(undefined);
    delay = 2800;
  }
  if (pendingAction) {
    const nextAction = pendingAction;
    pendingAction = undefined;
    void request(nextAction);
  } else {
    timer = setTimeout(request, delay);
  }
}

for (const id of controls) element(id).addEventListener("click", () => void request(id));
element("retry").addEventListener("click", () => void request("resume"));
element("skip-rest").addEventListener("click", () => void request("skipRest"));

let savedMutePreference;
async function setMutePreference(enabled) {
  const input = element("muted-playback");
  const error = element("settings-error");
  input.disabled = true;
  try {
    const message = enabled === undefined ? { type: "preferences" } : { type: "setMutedPlayback", enabled };
    const response = await chrome.runtime.sendMessage(message);
    if (typeof response?.mutedPlayback !== "boolean") throw new Error("Missing mute preference");
    savedMutePreference = response.mutedPlayback;
    input.checked = savedMutePreference;
    if (response.applied === true) element("muted-status").hidden = !savedMutePreference;
    error.textContent = response.applied === false ? "设置已保存，当前播放器待连接。" : "";
    error.hidden = !error.textContent;
    if (enabled === undefined) {
      element("webhook-url").value = response.webhookUrl || "";
      if (response.rest) {
        element("rest-enabled").checked = response.rest.enabled;
        element("rest-every").value = response.rest.every;
        for (const id of ["rest-enabled", "rest-every", "rest-save"]) element(id).disabled = false;
      }
    }
  } catch {
    input.checked = savedMutePreference ?? false;
    error.textContent = "未能读取或保存静音设置。";
    error.hidden = false;
  } finally {
    input.disabled = false;
    if (enabled === undefined) element("webhook-save").disabled = false;
  }
}
element("muted-playback").addEventListener("change", (event) => void setMutePreference(event.target.checked));
void setMutePreference();

element("rest-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = element("rest-save");
  const status = element("rest-status");
  button.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({ type: "setRestPreference",
      enabled: element("rest-enabled").checked, every: element("rest-every").valueAsNumber });
    status.textContent = response?.rest ? "设置已保存，从下一门完成的课程开始应用。" : response?.error || "休息设置未保存。";
  } catch {
    status.textContent = "休息设置未保存。";
  } finally {
    button.disabled = false;
  }
});

async function saveWebhook(event) {
  event.preventDefault();
  const input = element("webhook-url");
  const button = element("webhook-save");
  const status = element("webhook-status");
  const value = input.value.trim();
  const target = globalThis.courseFlowAlerts.endpoint(value);
  if (value && !target) {
    status.textContent = "请输入有效的 HTTPS 地址。";
    return;
  }

  button.disabled = true;
  input.disabled = true;
  try {
    if (target && !await chrome.permissions.request({ origins: [target.permission] })) {
      status.textContent = "站点未授权，设置未保存。";
      return;
    }
    const result = await chrome.runtime.sendMessage({ type: "setWebhook", url: target?.url ?? "" });
    if (typeof result?.webhookUrl !== "string") throw new Error("Webhook setting failed");
    input.value = result.webhookUrl;
    status.textContent = result.webhookUrl ? "已启用告警。" : "已关闭 Webhook。";
  } catch {
    status.textContent = "Webhook 设置未保存。";
  } finally {
    button.disabled = false;
    input.disabled = false;
  }
}
element("webhook-form").addEventListener("submit", (event) => void saveWebhook(event));

async function readJournal() {
  const result = await chrome.runtime.sendMessage({ type: "journal" });
  if (!Array.isArray(result?.journal)) throw new Error("无法读取本地日志。");
  return result.journal;
}

async function showJournal() {
  const list = element("journal-items");
  try {
    journal = await readJournal();
    const items = journal.slice(-12).reverse().map(({ time, event, episode, detail, module, state, retry, userAction }) => {
      const row = document.createElement("li");
      const fields = [new Date(time).toLocaleTimeString(), event, episode, detail];
      if (retry || userAction) fields.push(module, state, retry, userAction);
      row.textContent = fields.filter(Boolean).join(" · ");
      return row;
    });
    list.replaceChildren(...items);
    if (!items.length) list.textContent = "暂无记录";
  } catch (error) {
    list.textContent = error.message;
  }
}

element("journal").addEventListener("toggle", () => {
  if (element("journal").open) void showJournal();
});
element("export").addEventListener("click", async () => {
  try {
    const { bundle } = await chrome.runtime.sendMessage({ type: "diagnosticsPackage" });
    if (!bundle) throw new Error("未能生成诊断包，请重试。");
    const file = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const address = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = address;
    anchor.download = "buct-course-player-diagnostics.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(address), 1000);
  } catch (error) {
    element("journal-items").textContent = error.message;
  }
});
void request();
