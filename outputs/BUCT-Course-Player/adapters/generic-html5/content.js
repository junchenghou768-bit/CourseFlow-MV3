"use strict";

(() => {
  if (globalThis.courseFlowGenericAttached) return;
  globalThis.courseFlowGenericAttached = true;

  const player = globalThis.genericHtml5Player;
  const task = globalThis.courseFlowTask;
  const interaction = globalThis.courseFlowInteraction;
  const media = globalThis.courseFlowMedia;
  const mute = media.createMute();
  const recovery = globalThis.courseFlowWatchdog.monitor(schedule);
  const delay = interaction.actionDelay();
  const loadTimeout = 45_000;
  const sampleProgress = globalThis.courseFlowSampleProgress;
  const events = ["timeupdate", "playing", "pause", "waiting", "stalled", "loadedmetadata", "canplay", "error",
    "seeking", "seeked", "ended", "volumechange", "emptied"];
  const viewUrl = location.href;
  let queue = Promise.resolve();
  let state;
  let connected = false;
  let held = false;
  let inactive = false;
  let timer;
  let deadlineTimer;
  let selection;
  let sample;
  let confirmed = false;
  let playedOnDocument = false;
  let ended = false;
  let playAttempt;
  let playError;
  let waitingAt;
  let requestedReload = false;
  let pendingReload = false;

  function enqueue(run) {
    const next = queue.then(run);
    queue = next.catch(() => {});
    return next;
  }

  function schedule() {
    if (timer !== undefined || inactive || held || state?.mode !== "running") return;
    timer = setTimeout(() => {
      timer = undefined;
      void enqueue(reconcile).catch(() => cancel());
    }, 80);
  }

  function cancel() {
    held = true;
    delay.cancel();
    recovery.pause();
    clearTimeout(timer);
    clearTimeout(deadlineTimer);
    timer = undefined;
    deadlineTimer = undefined;
    playAttempt = undefined;
  }

  function bind(next) {
    if (selection?.video === next?.video) {
      selection = next;
      return;
    }
    for (const event of events) selection?.video?.removeEventListener(event, changed);
    selection = next;
    waitingAt = undefined;
    for (const event of events) selection?.video?.addEventListener(event, changed);
  }

  function canRun() {
    return connected && !inactive && !held && !document.hidden && location.href === viewUrl && state?.mode === "running";
  }

  function stillSelected() {
    const current = player.inspect(document);
    return selection && current.video === selection.video && current.source === selection.source;
  }

  async function authorized() {
    const revision = state?.revision;
    if (!canRun()) return false;
    const result = await chrome.runtime.sendMessage({ type: "authorizeMedia", revision }).catch(() => null);
    return result?.allowed === true && revision === state?.revision && canRun();
  }

  async function attach() {
    const version = mute.revision();
    const response = await chrome.runtime.sendMessage({ type: "attach", hidden: document.hidden });
    connected = Boolean(response && !response.error);
    if (!connected) return;
    state = response.state;
    mute.restore(response.mutedPlayback, version);
    schedule();
  }

  async function save(mode, phase, event, error = "", type = "save") {
    const video = selection?.video;
    const response = await chrome.runtime.sendMessage({ type, revision: state?.revision,
      state: { mode, phase, error }, entry: { event, module: "通用 HTML5", state: mode, detail: error,
        ...(mode === "blocked" && { snapshot: { hidden: document.hidden, dialog: player.inspect(document).reason === "dialog" ? "blocked" : "none",
          dom: { video: Boolean(video) }, media: video && { paused: video.paused, readyState: video.readyState,
            networkState: video.networkState, currentTime: video.currentTime } } }) } });
    if (!response || response.error) throw new Error(response?.error ?? "无法连接通用模式任务。");
    state = response.state;
  }

  async function block(error, kind = "manualPlay") {
    recovery.pause();
    clearTimeout(deadlineTimer);
    playAttempt = undefined;
    await save("blocked", { kind }, "通用 HTML5 已暂停", error);
  }

  function changed(event) {
    if (event.target !== selection?.video || inactive || held) return;
    const video = selection.video;
    if (event.type === "ended" && event.isTrusted && video.ended) ended = true;
    if ((event.type === "waiting" || event.type === "stalled" || event.type === "error") &&
        confirmed && waitingAt === undefined) {
      waitingAt = video.currentTime;
      recovery.pause();
    }
    if (event.type === "timeupdate" && waitingAt !== undefined && video.currentTime > waitingAt + 0.10) waitingAt = undefined;
    if (event.type === "seeking" || event.type === "emptied") {
      sample = null;
      confirmed = false;
      playedOnDocument = false;
      recovery.pause();
    }
    if (event.type === "pause" && !video.ended && !video.error && (playedOnDocument || video.currentTime > 0) && canRun()) {
      // A native pause may be a user action. A paused video does not count as a running stall.
      cancel();
      void enqueue(async () => {
        if (state?.mode === "running") await save("paused", { kind: "ready" }, "播放器已暂停");
      }).catch(() => {});
      return;
    }
    if (event.type === "volumechange" && !video.muted && canRun()) {
      void authorized().then((allowed) => {
        if (allowed && selection?.video === video && stillSelected() && interaction.inView(video)) mute.apply(video, true);
      });
    }
    schedule();
  }

  async function tryPlay() {
    const original = selection;
    if (playAttempt || !canRun() || !await delay.wait() || !canRun() ||
        !await authorized() || selection !== original || !stillSelected()) return;
    const video = original.video;
    if (!interaction.inView(video) || video.ended || video.seeking) return;
    mute.apply(video, true);
    if (!video.paused) return;
    const attempt = { video, at: Date.now() };
    playAttempt = attempt;
    function reportError(error) {
      if (playAttempt !== attempt) return;
      if (error?.name === "NotAllowedError") playError = "浏览器或站点要求本人播放。请在网页点播放后重试。";
      else if (state?.phase?.kind !== "watchdog") playError = "播放器暂时无法起播。请检查网络或在网页点播放后重试。";
      schedule();
    }
    try {
      void Promise.resolve(video.play()).catch(reportError);
    } catch (error) {
      reportError(error);
    }
  }

  async function reload() {
    if (!await authorized() || !stillSelected() || selection.video.ended || selection.video.seeking ||
        !interaction.inView(selection.video)) return;
    pendingReload = false;
    requestedReload = true;
    recovery.pause();
    try { location.reload(); }
    catch { await block("刷新失败。请手动检查原播放页。", "watchdog"); }
  }

  async function reconcile() {
    clearTimeout(deadlineTimer);
    if (!canRun() || requestedReload) { recovery.pause(); return; }
    const current = player.inspect(document);
    if (!current.video) {
      await block(player.messages[current.reason], current.reason === "dialog" ? "siteDialog" : "manualPlay");
      return;
    }
    if (selection && (current.video !== selection.video || current.source !== selection.source)) {
      await block(player.messages.changed);
      return;
    }
    const phase = state.phase;
    if (phase?.kind === "watchdog" && phase.source !== current.source) {
      await block(player.messages.changed, "watchdog");
      return;
    }
    if (!selection) {
      bind(current);
      if (!await authorized()) return;
      if (!stillSelected()) { schedule(); return; }
      if (interaction.inView(selection.video) && !selection.video.ended) mute.apply(selection.video, true);
    }
    const video = selection.video;
    if (video.ended) {
      if (!ended || !playedOnDocument) await block(player.messages.ended);
      else {
        recovery.pause();
        await save("finished", null, "当前 HTML5 视频自然播放完毕");
      }
      return;
    }
    if (!interaction.inView(video)) { await block(player.messages.covered); return; }
    if (video.seeking) { recovery.pause(); return; }

    if (!confirmed) {
      sample = sampleProgress(sample, video, performance.now());
      if (media.confirmed(sample)) {
        confirmed = true;
        playedOnDocument = true;
        pendingReload = false;
        playAttempt = undefined;
        playError = undefined;
        recovery.pause();
        await save("running", { kind: "playing" }, "通用 HTML5 已确认真实播放");
      }
    }
    if (playError && video.paused) { await block(playError); return; }
    if (pendingReload) { await reload(); return; }
    const step = state.phase?.kind === "watchdog" ? state.phase.step : null;
    if (!confirmed && !step) {
      if (!playAttempt && video.paused) await tryPlay();
      if (!canRun()) return;
      const deadline = (playAttempt?.at ?? state.phase?.since ?? Date.now()) + loadTimeout;
      if (Date.now() >= deadline) { await block("在等待期限内未核验到视频进度增长。请在网页检查播放器后重试。"); return; }
      deadlineTimer = setTimeout(schedule, Math.min(320, deadline - Date.now()));
      return;
    }
    if (step === "reload" && video.paused && !playAttempt) await tryPlay();
    if (!canRun()) return;
    const action = recovery.sample(performance.now(), video.currentTime, step, loadTimeout);
    if (action === "restart") {
      confirmed = false;
      sample = null;
      playAttempt = undefined;
      recovery.pause();
      await save("running", { kind: "watchdog", step: "restart", source: selection.source }, "检测到 HTML5 视频停滞");
      if (video.paused) await tryPlay();
      if (canRun()) recovery.sample(performance.now(), 0, "restart", loadTimeout);
    } else if (action === "reload") {
      await save("running", { kind: "watchdog", step: "reload", source: selection.source }, "HTML5 视频停滞，准备刷新一次");
      pendingReload = true;
      await reload();
    } else if (action === "block") {
      await block("刷新后仍未核验到真实进度。请检查网络和网页播放器。", "watchdog");
    } else if (step && !confirmed) {
      deadlineTimer = setTimeout(schedule, 320);
    }
  }

  function status() {
    const current = player.inspect(document);
    const video = current.video;
    return { view: "generic", mode: state?.mode ?? "idle", ready: connected, course: "通用 HTML5",
      detail: current.reason ? player.messages[current.reason] : confirmed ? "已核验真实播放进度" : "控制当前页面的一个标准视频",
      phase: state?.phase?.kind, error: state?.error ?? "", rates: [], rate: video?.playbackRate ?? 1,
      time: video?.currentTime, duration: Number.isFinite(video?.duration) ? video.duration : undefined,
      mutedAutoplay: Boolean(video?.muted), dialog: current.reason === "dialog" ? "blocked" : undefined };
  }

  async function command(action) {
    if (action === "pause" || action === "stop") {
      if (state && ["running", "paused", "blocked"].includes(state.mode)) {
        const video = selection?.video;
        await save(action === "pause" ? "paused" : "stopped", null, action === "pause" ? "用户暂停 HTML5 视频" : "用户停止通用模式任务");
        if (video && !video.paused && stillSelected()) video.pause();
        bind(undefined);
      }
    } else if (action === "start" || action === "resume") {
      const resume = action === "resume" && ["paused", "blocked"].includes(state?.mode);
      if (!connected || (!resume && (action === "resume" || ["running", "paused", "blocked"].includes(state?.mode)))) {
        return { status: status() };
      }
      cancel();
      bind(undefined);
      requestedReload = false;
      pendingReload = false;
      sample = null;
      confirmed = false;
      playedOnDocument = false;
      ended = false;
      playError = undefined;
      await save("running", { kind: "ready", since: Date.now() }, "启动通用 HTML5", "", resume ? "save" : "start");
      held = false;
      schedule();
    }
    return { status: status() };
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === "genericDetached") {
      cancel();
      bind(undefined);
      connected = false;
      state = null;
      return false;
    }
    if (message?.type === "healthCheck") {
      if (!connected) void enqueue(attach).catch(() => cancel());
      else schedule();
      respond({ learningPage: connected });
      return false;
    }
    if (message?.type === "setMutedPlayback" && typeof message.enabled === "boolean") {
      const video = connected ? player.inspect(document).video : null;
      respond({ applied: mute.set(video && (!selection || stillSelected()) ? video : null, message.enabled) });
      return false;
    }
    if (message?.type === "inspect") {
      if (!connected) {
        enqueue(attach).then(() => respond({ status: status() }), () => respond({ status: status() }));
        return true;
      }
      respond({ status: status() });
      return false;
    }
    if (message?.type !== "command") return false;
    if (["pause", "stop"].includes(message.action)) cancel();
    enqueue(() => command(message.action)).then(respond, (error) => respond({ error: error.message, status: status() }));
    return true;
  });

  new MutationObserver(schedule).observe(document.documentElement, { subtree: true, childList: true, attributes: true,
    attributeFilter: ["src", "class", "style", "hidden", "inert", "open", "role", "aria-modal", "aria-hidden"] });
  document.addEventListener("visibilitychange", () => {
    recovery.pause();
    delay.cancel();
    if (connected && state?.mode === "running") task.sendVisibility(document.hidden);
    schedule();
  });
  window.addEventListener("pagehide", () => { inactive = true; cancel(); });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    inactive = false;
    held = false;
    void enqueue(attach).catch(() => cancel());
  });
  void enqueue(attach).catch(() => cancel());
})();
