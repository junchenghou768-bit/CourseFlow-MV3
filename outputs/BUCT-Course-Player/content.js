"use strict";

(() => {
  const platform = globalThis.buctPlatform;
  const sampleProgress = globalThis.buctSampleProgress;
  const CheckpointHandler = globalThis.LongVideoCheckpointHandler;
  const watchdog = globalThis.buctPlaybackWatchdog;
  if (!platform || !sampleProgress || !CheckpointHandler || !watchdog || globalThis.buctCoursePlayerV7) return;
  globalThis.buctCoursePlayerV7 = true;
  const { player: dom, labels, availableLink } = globalThis.buctDom;
  const task = globalThis.buctTaskState;
  const diagnostics = globalThis.buctDiagnostics;
  const actionDelay = task.actionDelay();

  const TIMEOUT = 40_000;
  const PLAY_TIMEOUT = 12_000;
  const LOAD_TIMEOUT = 45_000;
  const DISMISS_TIMEOUT = 15_000;
  const PAGE_WAIT = 1000;
  const MEDIA_ERR_NETWORK = 2;
  const { isFullscreenOverlay, playlist, pageDialog, speedOptions } = platform;
  const watchedContext = [dom.watchedContext, dom.dialogs].join(", ");
  const watchedNodes = [dom.watchedNodes, dom.dialogs].join(", ");
  const watchedDescendants = [dom.watchedDescendants, dom.dialogs].join(", ");
  const documentStarted = Date.now();
  const checkpoints = new CheckpointHandler();
  const watchdogClock = watchdog.create();
  const playbackInputs = [dom.frameVideo, dom.playOverlay, dom.playBar].join(", ");
  const openedBookmarks = new WeakSet();
  const mediaEvents = ["play", "playing", "pause", "ended", "loadstart", "loadedmetadata",
    "canplay", "waiting", "stalled", "emptied", "error", "ratechange", "seeking", "timeupdate", "volumechange"];
  let state = null;
  let attached = false;
  let video = null;
  let playedOnPage = false;
  let endedOnPage = false;
  let playAttempt = null;
  let progressSample = null;
  let progressWait = null;
  let waitingForResume = false;
  let bookmarkDeadline;
  let returnRequested = false;
  let checkpointWait;
  let observedDocuments = [];
  let nativePauseNoted = false;
  let trustedManualPhase;
  let sawPlaying = false;
  let reportedMedia;
  let speedRequest = null;
  let inactive = false;
  let holdRequested = false;
  let queued = Promise.resolve();
  let scanTimer;
  let deadlineTimer;
  let watchdogTimer;
  let buffering = false;
  let userPaused = false;
  let pauseIntentUntil = -Infinity;
  let recoveryReloadNeeded = false;
  let recoveryFromThisDocument = false;
  let mutedPlayback = true;
  let muteRevision = 0;
  let pendingSwitch;
  let pendingFinish;
  let pendingCheckpoint;
  let notice;

  function status() {
    const list = playlist();
    const completed = list.entries.filter((entry) => entry.completed).length;
    const media = platform.media();
    const dialog = pageDialog()?.kind;
    const rates = speedOptions().map(({ rate }) => rate);
    let detail = "等待启动";
    if (state?.mode === "running") {
      if (state.phase?.kind === "catalogReturn") detail = "正在返回原精品课程目录";
      else if (dialog === "resume") detail = state.catalog ? "正在核对平台保存的续播位置" : "等待您在网页选择原生续播";
      else if (state.phase?.kind === "ack") detail = "等待平台刷新并核验绿色圆点";
      else if (state.phase?.kind === "ending") detail = "等待平台的结束通知";
      else if (state.phase?.kind === "switch") detail = "正在打开下一分集";
      else if (state.phase?.kind === "checkpointAuto") detail = state.phase.step === "dismiss"
        ? "正在等待长视频暂停提示关闭" : "正在核验当前分集恢复播放";
      else if (document.hidden) detail = "等待播放标签页可见";
      else if (userPaused && media?.paused) detail = "播放器已暂停，等待您继续播放";
      else if (state.phase?.kind === "watchdog") detail = "正在核验播放器自愈结果";
      else if (media && !media.paused) detail = playedOnPage ? "已确认播放进度增长" : "正在核验真实播放进度";
      else if (playedOnPage) detail = "播放器已暂停，等待您继续播放";
      else if (playAttempt) detail = "已操作原生播放按钮，正在核验";
      else detail = "等待播放器";
    }
    return {
      ready: list.ready && attached,
      course: platform.course(),
      episode: platform.episode() || list.current?.name,
      completed: list.ready ? completed : null,
      remaining: list.ready ? list.entries.length - completed : null,
      skipped: task.countSkipped(state),
      mutedAutoplay: Boolean(media?.muted),
      time: Number.isFinite(media?.currentTime) ? media.currentTime : null,
      duration: Number.isFinite(media?.duration) && media.duration > 0 ? media.duration : null,
      rate: media?.playbackRate ?? 1,
      rates,
      mode: state?.mode ?? "idle",
      phase: state?.phase?.kind,
      catalogRun: Boolean(state?.catalog),
      error: state?.error ?? "",
      detail,
      dialog,
      endStatus: state?.mode === "running" && ["ending", "ack"].includes(state.phase?.kind)
        ? "正在等待平台确认" : "自动处理",
      checkpointStatus: state?.phase?.kind === "checkpointAuto"
        ? (state.phase.step === "dismiss" ? "等待提示关闭" : "核验真实进度")
        : state?.mode === "blocked" && state.phase?.kind === "checkpoint" && state.phase.attempted
          ? "需要本人操作" : "自动处理"
    };
  }

  function enqueue(operation) {
    const result = queued.then(operation);
    queued = result.catch(() => {});
    return result;
  }

  async function attach() {
    const requested = muteRevision;
    const result = await chrome.runtime.sendMessage({ type: "attach", hidden: document.hidden });
    if (!result || result.error) throw new Error(result?.error || "后台未返回课程接入状态。");
    state = result.state;
    attached = true;
    if (muteRevision === requested && typeof result.mutedPlayback === "boolean") mutedPlayback = result.mutedPlayback;
    showNotice();
  }

  function entry(event, detail, diagnostic = {}) {
    if (!event) return undefined;
    return {
      event, detail, course: platform.course(), episode: platform.episode(),
      module: diagnostic.module ?? "连播流程",
      state: diagnostic.state ?? (state?.mode ?? "idle") + "/" + (state?.phase?.kind ?? ""),
      retry: diagnostic.retry,
      userAction: diagnostic.userAction,
      snapshot: diagnostic.snapshot
    };
  }

  async function record(event, detail, diagnostic) {
    const result = await chrome.runtime.sendMessage({
      type: "record",
      revision: state?.revision,
      entry: entry(event, detail, diagnostic)
    });
    if (!result || result.error) throw new Error(result?.error || "后台未确认诊断日志。");
  }

  async function save(mode, phase, error = state?.error ?? "", type = "save", event, detail, diagnostic = {}) {
    const result = await chrome.runtime.sendMessage({
      type,
      revision: state?.revision,
      state: { mode, phase, error },
      entry: entry(event, detail, { ...diagnostic, state: mode + "/" + (phase?.kind ?? "") })
    });
    if (!result) throw new Error("后台未确认运行状态。");
    if (Object.hasOwn(result, "state")) state = result.state;
    if (result.error) throw new Error(result.error);
    showNotice();
  }

  function showNotice() {
    const playerShell = document.querySelector(dom.shell);
    let sibling = playerShell?.nextElementSibling;
    while (sibling?.matches(dom.notice) && sibling.textContent.startsWith(labels.noticePrefix)) {
      const next = sibling.nextElementSibling;
      if (sibling !== notice) sibling.remove();
      sibling = next;
    }
    if (state?.mode !== "blocked") {
      notice?.remove();
      notice = null;
      return;
    }
    if (!notice) {
      notice = document.createElement("p");
      notice.setAttribute("role", "alert");
      Object.assign(notice.style, {
        backgroundColor: "#fff1eb",
        color: "#842f1b",
        padding: "12px 16px",
        borderRadius: "8px"
      });
      playerShell?.after(notice);
    }
    const message = labels.noticePrefix + state.error;
    if (notice.textContent !== message) notice.textContent = message;
  }

  function mediaChanged(event) {
    if (event.type === "volumechange") {
      applyPlaybackMute();
      return;
    }
    if (event.type === "timeupdate" && playedOnPage) return;
    if (["waiting", "stalled"].includes(event.type) && !buffering) {
      buffering = true;
      if (playedOnPage) suspendWatchdog();
    }
    if (event.type === "error" && playedOnPage && video.error?.code === MEDIA_ERR_NETWORK) suspendWatchdog();
    if (event.type === "playing") {
      userPaused = false;
      buffering = false;
      pauseIntentUntil = -Infinity;
      sawPlaying = true;
      endedOnPage = false;
      if (nativePauseNoted) {
        nativePauseNoted = false;
        playedOnPage = false;
      }
    }
    if (event.type === "ended") endedOnPage = true;
    const trustedPause = performance.now() <= pauseIntentUntil;
    if (event.type === "pause" && (trustedPause || playedOnPage || state?.phase?.kind === "watchdog") &&
        !video.ended && !pageDialog()) {
      // Native pause events also fire for script-driven and browser controls.
      // Only an observed buffering pause is actionable without a user action.
      const networkFailure = video.error?.code === MEDIA_ERR_NETWORK;
      userPaused = trustedPause || (!networkFailure && (!buffering || !mediaLoading()));
      if (userPaused) suspendWatchdog();
    }
    if (["ended", "seeking", "emptied"].includes(event.type)) suspendWatchdog();
    if (["seeking", "pause"].includes(event.type)) progressSample = null;
    if (event.type === "emptied") {
      playedOnPage = false;
      sawPlaying = false;
      progressSample = null;
      progressWait = null;
      speedRequest = null;
      buffering = false;
    }
    schedule();
  }

  function updateMedia() {
    const next = platform.media();
    if (next === video) {
      applyPlaybackMute();
      return;
    }
    for (const event of mediaEvents) video?.removeEventListener(event, mediaChanged);
    video = next;
    suspendWatchdog();
    buffering = false;
    playedOnPage = false;
    endedOnPage = false;
    sawPlaying = false;
    progressSample = null;
    progressWait = null;
    nativePauseNoted = false;
    speedRequest = null;
    for (const event of mediaEvents) video?.addEventListener(event, mediaChanged);
    applyPlaybackMute();
  }

  function applyPlaybackMute() {
    if (video && !video.muted && mutedPlayback && state?.mode === "running" && !inactive) video.muted = true;
  }

  function allowAction() {
    return !inactive && !holdRequested && !document.hidden && state?.mode === "running";
  }

  async function block(message, pauseMedia = true, phase = state.phase, diagnostic = {}) {
    const action = phase?.kind === "checkpoint" ? "本人点击网页的继续" :
      phase?.kind === "manualPlay" ? "若仍未播放，在网页点播放" : "检查网页提示";
    await save("blocked", phase, message, "save", "暂停处理", diagnostic.detail ?? message, {
      module: diagnostic.module ?? "连播流程",
      retry: diagnostic.retry ?? "检查后可恢复",
      userAction: diagnostic.userAction ?? action,
      snapshot: diagnostics.snapshot({ pathname: location.pathname, hidden: document.hidden,
        dialog: pageDialog()?.kind ?? "none",
        dom: { player: Boolean(document.querySelector(dom.shell)), playlist: Boolean(document.querySelector(dom.total)),
          playControl: Boolean(platform.playControl()), video: Boolean(video) }, media: video })
    });
    if (pauseMedia && video && !video.paused) video.pause();
  }

  function checkAgain(when) {
    deadlineTimer = setTimeout(schedule, Math.max(0, when - Date.now()));
  }

  async function waitFor(deadline, message, pauseMedia = true, phase = state.phase, diagnostic) {
    if (Date.now() >= deadline) await block(message, pauseMedia, phase, diagnostic);
    else checkAgain(deadline);
  }

  async function openEpisode(list, target, requireCompleted = true) {
    const phase = { kind: "switch", from: list.current.id, to: target.id, deadline: Date.now() + TIMEOUT };
    pendingSwitch = { requireCompleted };
    await save("running", phase, undefined, "save", "选定下一分集", target.name);
    await switchEpisode(phase, target);
  }

  async function switchEpisode(phase, target) {
    if (!allowAction()) return;
    if (!pageDialog() && !platform.checkpointReady(target.link)) target.link.scrollIntoView?.({ block: "center", inline: "nearest" });
    if (!await actionDelay.wait() || !allowAction()) return;
    const latest = playlist();
    const available = latest.entries.find(({ id }) => id === target.id);
    const dialog = pageDialog();
    const allowBookmark = state.catalog && dialog?.kind === "resume";
    if ((!dialog || allowBookmark) && latest.ready && latest.current.id === phase.from &&
        (!pendingSwitch.requireCompleted || latest.current.completed) && available && !available.completed &&
        available.link === target.link && availableLink(available.link) &&
        (allowBookmark || platform.checkpointReady(available.link))) {
      pendingSwitch = undefined;
      if (video && !video.paused) video.pause();
      if (allowBookmark) location.assign(available.link.href);
      else available.link.click();
    }
    checkAgain(pendingSwitch ? Math.min(Date.now() + 400, phase.deadline) : phase.deadline);
  }

  function matchesDirectory(list) {
    const catalog = state.catalog;
    if (!catalog?.target || list.entries.length !== catalog.target.lectures) return false;
    const back = platform.directoryReturn();
    return back?.type === "catalog" && back.lesson === catalog.lesson && back.stage === catalog.stage;
  }

  async function returnToCatalog(list) {
    if (!matchesDirectory(list) || list.entries.some(({ completed }) => !completed)) {
      await block("本门课的分讲或原目录尚未核验，已暂停返回。");
      return;
    }
    const phase = state.phase?.kind === "catalogReturn" ? state.phase :
      { kind: "catalogReturn", deadline: Date.now() + TIMEOUT };
    if (state.phase !== phase) {
      await save("running", phase, undefined, "save", "本门课程所有分讲已标绿",
        "返回原精品课程目录 · " + list.entries.length + " 讲", { module: "精品课程目录" });
    }
    const dialog = pageDialog();
    if (!returnRequested && allowAction() && (!dialog || dialog.kind === "resume")) {
      returnRequested = true;
      location.assign(state.catalog.url);
    }
    await waitFor(phase.deadline, "已确认课程完成，但尚未成功返回目录。");
  }

  async function nextEpisode(list) {
    const index = list.entries.indexOf(list.current);
    const ordered = [...list.entries.slice(index + 1), ...list.entries.slice(0, index)];
    const target = ordered.find((entry) => !entry.completed);
    if (target) await openEpisode(list, target);
    else if (state.catalog) await returnToCatalog(list);
    else await save("finished", null, undefined, "save", "列表全部完成", String(list.entries.length) + " 集");
  }

  async function continueBookmark(dialog) {
    bookmarkDeadline ??= Date.now() + DISMISS_TIMEOUT;
    if (!openedBookmarks.has(dialog.button) && dialog.button && platform.checkpointReady(dialog.button) && allowAction()) {
      if (!await actionDelay.wait() || !allowAction()) return;
      const current = pageDialog();
      if (current?.kind !== "resume" || current.button !== dialog.button || !platform.checkpointReady(current.button)) {
        schedule();
        return;
      }
      openedBookmarks.add(dialog.button);
      playAttempt = { started: Date.now(), source: "平台保存进度的继续播放按钮" };
      applyPlaybackMute();
      dialog.button.click();
      await record("已触发平台原生断点续播", "等待平台打开已有保存位置并核验真实进度", { module: "精品课程目录" });
      schedule();
      return;
    }
    await waitFor(bookmarkDeadline, "平台的原生续播选择尚未关闭。请检查网页提示。");
  }

  async function handleFinish(dialog, list) {
    if (state.phase?.kind === "ack" && (!pendingFinish || Date.now() >= state.phase.deadline)) {
      await waitFor(state.phase.deadline, "结束通知仍未关闭。请在网页处理后恢复。");
      return;
    }
    if (state.phase?.kind !== "ack") {
      pendingFinish = true;
      await save("running", { kind: "ack", episode: list.current.id, deadline: Date.now() + TIMEOUT },
        undefined, "save", "已识别普通结束通知", "点击确定后核验平台绿点");
    }
    if (!allowAction() || !await actionDelay.wait() || !allowAction()) return;
    const current = pageDialog();
    if (current?.kind === "finish" && current.button === dialog.button && platform.checkpointReady(current.button) &&
        playlist().current?.id === state.phase.episode) {
      pendingFinish = false;
      current.button.click();
    }
    checkAgain(pendingFinish ? Math.min(Date.now() + 400, state.phase.deadline) : state.phase.deadline);
  }

  function legacyCheckpoint() {
    return state?.mode === "blocked" && state.phase?.kind === "checkpoint" && !state.phase.attempted;
  }

  function checkpointDiagnostic(detail) {
    return { module: "长视频暂停提示", detail };
  }

  async function checkpointBlocked(message, episode, evidence = message) {
    await block(message, false, { kind: "checkpoint", attempted: true, episode },
      { ...checkpointDiagnostic(evidence + " · " + mediaEvidence()), retry: "等待本人继续播放" });
  }

  async function startCheckpoint(dialog, list) {
    const episode = list.current.id;
    if (legacyCheckpoint() && state.phase.episode !== episode) return;
    if (list.current.completed || video?.ended || endedOnPage) {
      await checkpointBlocked("当前分集已经结束或完成。长视频暂停提示需要检查。", episode);
      return;
    }
    if (checkpoints.hasAttempted(dialog.button)) {
      await checkpointBlocked("已尝试过此提示的继续按钮。请检查网页播放器。", episode);
      return;
    }
    if (checkpoints.firstSeen(dialog.button)) {
      checkpointWait = Date.now() + DISMISS_TIMEOUT;
      await record("检测到长视频暂停提示", "标题、正文和按钮结构均匹配", checkpointDiagnostic());
    }
    if (!video || !video.paused || video.error || !platform.checkpointReady(dialog.button)) {
      if (Date.now() >= checkpointWait) {
        await checkpointBlocked("长视频提示或播放器尚未可用。请检查网页上的继续按钮。", episode);
      } else {
        checkAgain(checkpointWait);
      }
      return;
    }
    if (state.phase?.kind !== "checkpointAuto") {
      pendingCheckpoint = true;
      const phase = {
        kind: "checkpointAuto", step: "dismiss", episode,
        dismissDeadline: Date.now() + DISMISS_TIMEOUT, deadline: Date.now() + LOAD_TIMEOUT
      };
      await save("running", phase, legacyCheckpoint() ? "" : undefined, "save",
        "已定位长视频继续按钮", "按钮可见且可用，准备触发原生操作", checkpointDiagnostic());
    }
    if (!allowAction() || !await actionDelay.wait() || !allowAction()) return;
    const current = pageDialog();
    const latest = playlist();
    if (current?.kind === "checkpoint" && current.button === dialog.button &&
        platform.checkpointReady(current.button) && video === platform.media() && video.paused && !video.ended && !video.error &&
        latest.ready && latest.current.id === episode && !latest.current.completed) {
      pendingCheckpoint = false;
      playedOnPage = false;
      progressSample = null;
      progressWait = null;
      sawPlaying = false;
      try {
        applyPlaybackMute();
        checkpoints.click(current.button);
      } catch (error) {
        await checkpointBlocked("网页继续按钮操作失败。请在网页检查后继续。", episode,
          error.name + " · " + error.message);
        return;
      }
      await record("已尝试触发长视频继续按钮", "网页原生按钮 · " + mediaEvidence(), checkpointDiagnostic());
    }
    checkAgain(pendingCheckpoint ? Math.min(Date.now() + 400, state.phase.dismissDeadline) : state.phase.dismissDeadline);
    if (!pendingCheckpoint) schedule();
  }

  async function verifyCheckpoint(dialog, list) {
    let phase = state.phase;
    if (phase.episode !== list.current.id) {
      await checkpointBlocked("播放页已切换，无法核验原分集的续播状态。", phase.episode);
      return;
    }
    if (dialog?.kind === "checkpoint") {
      if (Date.now() >= phase.dismissDeadline) {
        await checkpointBlocked("长视频提示仍在显示。请在网页点击「继续」。", phase.episode);
      } else if (pendingCheckpoint) {
        await startCheckpoint(dialog, list);
      } else {
        checkAgain(phase.dismissDeadline);
      }
      return;
    }
    if (phase.step === "dismiss") {
      phase = { ...phase, step: "verify" };
      await save("running", phase, undefined, "save", "长视频暂停提示已关闭",
        "正在读取同一分集的媒体时间", checkpointDiagnostic());
    }
    if (dialog?.kind === "finish" && (video?.ended || endedOnPage)) {
      await handleFinish(dialog, list);
      return;
    }
    if (allowAction() && !dialog && video && await confirmPlayback(list, "长视频暂停提示自动续播")) {
      await record("长视频播放已恢复", "同一分集的播放进度持续增加", checkpointDiagnostic());
      return;
    }
    if (Date.now() >= phase.deadline || video?.error) {
      await checkpointBlocked("提示已关闭，播放器尚未持续前进。请检查网页播放器。", phase.episode);
    } else {
      checkAgain(phase.deadline);
    }
  }

  function mediaLoading() {
    return video && video.networkState === HTMLMediaElement.NETWORK_LOADING &&
      video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA;
  }

  function playbackDeadline(wait) {
    // canplay can arrive before the site's playing event. Keep the wait
    // granted to a load even after the browser stops reporting it as busy.
    if (mediaLoading()) wait.loadObserved = true;
    return wait.started + (wait.loadObserved ? LOAD_TIMEOUT : PLAY_TIMEOUT);
  }

  function mediaEvidence() {
    return video ? "暂停=" + video.paused + "，readyState=" + video.readyState +
      "，networkState=" + video.networkState + "，playing 事件=" + sawPlaying : "播放器元素尚未创建";
  }

  function playDiagnostic(message) {
    return { module: "播放启动", detail: message + " · " + mediaEvidence() };
  }

  function suspendWatchdog() {
    clearTimeout(watchdogTimer);
    watchdogTimer = undefined;
    watchdogClock.reset();
  }

  function scheduleWatchdog(delay = watchdog.interval) {
    if (watchdogTimer !== undefined) return;
    watchdogTimer = setTimeout(() => {
      watchdogTimer = undefined;
      schedule();
    }, delay);
  }

  function canRecover(episode) {
    if (!allowAction() || userPaused || pageDialog() || video?.seeking || video?.ended || video !== platform.media()) return false;
    const list = playlist();
    return list.ready && list.current?.id === episode && !list.current.completed;
  }

  function recoveryEvidence() {
    const time = video?.currentTime;
    return "分集进度=" + (Number.isFinite(time) ? time.toFixed(2) + "秒" : "不可读") + " · " + mediaEvidence();
  }

  async function startWatchdogRecovery(episode, position) {
    const phase = { kind: "watchdog", step: "restart", episode, position };
    await save("running", phase, "", "save", "看门狗发现播放停滞", recoveryEvidence(), { module: "播放看门狗" });
    playedOnPage = false;
    progressSample = null;
    suspendWatchdog();
    if (!canRecover(episode)) return;
    const control = video?.paused && platform.playControl();
    if (control) await clickRecoveryControl(control);
    else await record("看门狗等待播放器响应", "没有可安全触发的播放按钮，保持当前播放状态", { module: "播放看门狗" });
    if (canRecover(episode)) {
      watchdogClock.sample(performance.now(), 0);
      scheduleWatchdog();
    }
  }

  async function clickRecoveryControl(control) {
    try {
      applyPlaybackMute();
      control.button.click();
    } catch (error) {
      await record("看门狗原生播放未成功", error.message, { module: "播放看门狗" });
      return;
    }
    await record("看门狗尝试原生播放", control.source, { module: "播放看门狗" });
  }

  async function reloadForRecovery(phase) {
    await save("running", { ...phase, step: "reload", position: video?.currentTime ?? phase.position }, "", "save",
      "看门狗记录现场并准备刷新", recoveryEvidence(), { module: "播放看门狗" });
    suspendWatchdog();
    progressSample = null;
    recoveryReloadNeeded = true;
    recoveryFromThisDocument = true;
    await requestRecoveryReload(phase.episode);
  }

  async function requestRecoveryReload(episode) {
    if (!canRecover(episode)) return;
    recoveryReloadNeeded = false;
    watchdogClock.sample(performance.now(), 0);
    scheduleWatchdog();
    try {
      location.reload();
    } catch {
      suspendWatchdog();
      await block("刷新播放页失败。请手动刷新后点击恢复。", false, state.phase,
        { module: "播放看门狗", detail: recoveryEvidence() });
    }
  }

  async function watchPlayback(list) {
    const episode = list.current.id;
    if (!canRecover(episode)) return;
    const phase = state.phase;
    const recovering = phase?.kind === "watchdog";
    if (recovering) {
      if (phase.episode !== episode) {
        await block("播放页已经切换，无法核验原分集的自愈结果。", false);
        return;
      }
      if (recoveryReloadNeeded) {
        await requestRecoveryReload(episode);
        return;
      }
      if (video && !video.error && await confirmPlayback(list, "看门狗核验自愈")) {
        suspendWatchdog();
        await record("看门狗确认播放已恢复", recoveryEvidence(), { module: "播放看门狗" });
        if (canRecover(episode)) {
          watchdogClock.sample(performance.now(), video.currentTime);
          scheduleWatchdog();
        }
        return;
      }
      if (phase.step === "reload" && !recoveryFromThisDocument && !playAttempt && video?.paused) {
        const control = platform.playControl();
        if (control) {
          playAttempt = { started: Date.now(), source: control.source };
          await clickRecoveryControl(control);
        }
      }
    }

    const observation = watchdogClock.sample(performance.now(), recovering ? 0 : video?.currentTime);
    if (!recovering && observation.stalledFor >= watchdog.stallLimit) {
      await startWatchdogRecovery(episode, video.currentTime);
    } else if (phase?.step === "restart" && observation.stalledFor >= watchdog.interval) {
      await reloadForRecovery(phase);
    } else if (phase?.step === "reload" && observation.stalledFor >= LOAD_TIMEOUT) {
      suspendWatchdog();
      await block("播放器经原生恢复和页面刷新后仍未确认播放。请检查网络或播放器后点击恢复。", false,
        phase, { module: "播放看门狗", detail: recoveryEvidence() });
    } else {
      scheduleWatchdog(observation.nextIn);
    }
  }

  async function confirmPlayback(list, origin) {
    progressSample = sampleProgress(progressSample, video, performance.now());
    if (!progressSample || progressSample.advances < 2 || progressSample.time - progressSample.from < 0.38) {
      return false;
    }
    const range = progressSample.from.toFixed(2) + " → " + progressSample.time.toFixed(2) + " 秒";
    await save("running", { kind: "playing", episode: list.current.id },
      undefined, "save", "已确认真实播放", origin + " · " + range,
      { module: "播放核验" });
    playedOnPage = true;
    playAttempt = null;
    progressWait = null;
    trustedManualPhase = undefined;
    return true;
  }

  function observesManualPlayback() {
    return state?.mode === "blocked" && (state.phase?.kind === "manualPlay" ||
      (state.phase?.kind === "checkpoint" && (trustedManualPhase === state.phase ||
        (state.phase.attempted && !pageDialog()))));
  }

  async function checkManualPlayback() {
    if (document.hidden) return;
    const dialog = pageDialog();
    if (state.phase.kind === "manualPlay" && dialog?.kind === "blocked") {
      await block("网页有待处理的提示。处理后请在扩展点击恢复。", false,
        { kind: "siteDialog", episode: state.phase.episode },
        { module: "平台提示", retry: "本人处理后可恢复" });
      return;
    }
    if (dialog || !video || video.paused) return;
    const list = playlist();
    if (!list.ready || list.current.id !== state.phase.episode) return;
    const origin = trustedManualPhase === state.phase ? "本人操作" : "原生播放器开始播放";
    await confirmPlayback(list, origin);
  }

  async function playCurrent(list) {
    const manualPhase = { kind: "manualPlay", episode: list.current.id };
    if (video?.error) {
      if (playedOnPage && video.error.code === MEDIA_ERR_NETWORK) return;
      const message = "播放器报告媒体错误，代码 " + video.error.code + "。请检查网页后点击恢复。";
      await block(message, true, state.phase, playDiagnostic(message));
      return;
    }
    if (video && !video.paused) {
      if (!playedOnPage) {
        progressWait ??= playAttempt ?? { started: Date.now() };
        const origin = playAttempt?.source ?? "页面或本人已开始播放";
        if (!await confirmPlayback(list, origin)) {
          const loading = mediaLoading();
          const message = loading ? "网页仍未加载可播放数据。可在播放器开始响应后继续。" :
            "播放器尚无连续进度。网页实际开始播放后将继续核验。";
          await waitFor(playbackDeadline(progressWait),
            message, false, manualPhase, playDiagnostic(message));
          return;
        }
      }
      const highest = speedOptions()[0];
      if (allowAction() && !pageDialog() && highest && video.playbackRate !== highest.rate &&
          speedRequest !== highest.rate) {
        speedRequest = highest.rate;
        highest.element.click();
      }
      return;
    }
    if (playedOnPage) {
      if (!nativePauseNoted) {
        nativePauseNoted = true;
        await record("原生播放器暂停", "保留暂停状态，等待网页继续播放");
      }
      return;
    }
    if (playAttempt) {
      const loading = mediaLoading();
      const deadline = playbackDeadline(playAttempt);
      const message = loading ? "已尝试原生播放，视频数据仍未就绪。可等待网页响应。" :
        "已点击原生播放按钮，播放器仍暂停。若网页没开始播放，请点网页播放键一次。";
      await waitFor(deadline, message, false, manualPhase, playDiagnostic(message));
      return;
    }
    const control = platform.playControl();
    if (control && video) {
      if (!allowAction() || pageDialog() || video !== platform.media() || !video.paused) return;
      playAttempt = { started: Date.now(), source: control.source };
      try {
        applyPlaybackMute();
        control.button.click();
      } catch {
        await block("原生播放未能启动。请在网页点播放。", false, manualPhase, playDiagnostic("原生按钮操作未完成。"));
        return;
      }
      await record("已触发原生播放控件", control.source + " · " + mediaEvidence(), { module: "播放启动" });
      checkAgain(playbackDeadline(playAttempt));
    } else {
      const message = !video && platform.inaccessiblePlayerFrame()
        ? "播放器在页面无法访问的框架内。请使用网页的播放器。"
        : "未找到可用的原生播放按钮。请检查播放器和页面提示。";
      await waitFor(Math.max(documentStarted + TIMEOUT, (state.phase?.began ?? 0) + TIMEOUT),
        message);
    }
  }

  async function reconcile() {
    clearTimeout(deadlineTimer);
    syncObservers();
    updateMedia();
    if (inactive || holdRequested) {
      suspendWatchdog();
      return;
    }
    const dialog = pageDialog();
    if (!allowAction() || dialog || userPaused || video?.seeking || video?.ended) suspendWatchdog();
    const handleCheckpoint = dialog?.kind === "checkpoint" && (legacyCheckpoint() ||
      (state?.mode === "blocked" && state.phase?.kind === "manualPlay"));
    if (observesManualPlayback() && !handleCheckpoint) {
      await checkManualPlayback();
      return;
    }
    if (state?.mode !== "running" && !handleCheckpoint) return;
    if (dialog?.kind === "blocked") {
      await block("网页出现需要本人处理的提示。处理后请在扩展中点击恢复。");
      return;
    }
    if (document.hidden) return;
    if (dialog?.kind === "resume" && !state.catalog &&
        !(state.phase?.kind === "watchdog" && state.phase.step === "reload")) {
      if (!waitingForResume) {
        waitingForResume = true;
        await record("等待平台原生续播选择", "保留平台已保存的播放位置");
      }
      return;
    }
    waitingForResume = false;
    if (dialog?.kind !== "resume") bookmarkDeadline = undefined;
    if (Date.now() < documentStarted + PAGE_WAIT) {
      checkAgain(documentStarted + PAGE_WAIT);
      return;
    }
    const list = playlist();
    if (!list.ready || !platform.course()) {
      await waitFor(documentStarted + TIMEOUT, "无法核对播放列表。请刷新播放页并检查平台结构。");
      return;
    }
    if (state.catalog && !matchesDirectory(list)) {
      await block("此播放页的分讲数量或返回目录与刚选课程不符。");
      return;
    }
    if (state.phase?.kind === "catalogReturn") {
      await returnToCatalog(list);
      return;
    }
    if (state.phase?.kind === "catalogOpen") {
      const first = list.entries.find((entry) => !entry.completed);
      if (!first) {
        await returnToCatalog(list);
        return;
      }
      if (first !== list.current && (!dialog || dialog.kind === "resume")) {
        await openEpisode(list, first, false);
        return;
      }
      await save("running", { kind: "ready", began: Date.now() }, undefined, "save", "已打开目录选定课程",
        state.catalog.target.name, { module: "精品课程目录" });
    }
    if (state.phase?.kind === "checkpointAuto") {
      await verifyCheckpoint(dialog, list);
      return;
    }
    if (dialog?.kind === "checkpoint" && state.phase?.kind !== "switch") {
      await startCheckpoint(dialog, list);
      return;
    }
    if (video && video !== reportedMedia) {
      reportedMedia = video;
      await record("已绑定真实播放器", "顶层 HTML5 video 已订阅自然结束与进度事件", { module: "页面接入" });
    }
    let phase = state.phase;
    if (phase?.kind === "switch") {
      if (list.current.id !== phase.to) {
        const target = list.entries.find(({ id, completed }) => id === phase.to && !completed);
        if (pendingSwitch && target && Date.now() < phase.deadline && (!dialog || dialog.kind === "resume")) await switchEpisode(phase, target);
        else await waitFor(phase.deadline, "未能打开指定分集。请查看网页后点击恢复重试。");
        return;
      }
      await save("running", { kind: "ready", began: Date.now() }, undefined, "save", "已进入目标分集", list.current.name);
      phase = state.phase;
    }
    if (!allowAction()) return;
    if (dialog?.kind === "resume" && !list.current.completed) {
      await continueBookmark(dialog);
      return;
    }
    if (["ack", "ending"].includes(phase?.kind) && phase.episode !== list.current.id) {
      await block("页面已切换，无法核验刚结束的分集。请核对绿色圆点后恢复。");
      return;
    }
    if (dialog?.kind === "finish") {
      await handleFinish(dialog, list);
    } else if (phase?.kind === "ack" || phase?.kind === "ending") {
      if (list.current.completed && (phase.kind === "ack" || phase.documentStarted !== documentStarted)) {
        await record("已核验绿色完成标记", list.current.name);
        await nextEpisode(list);
      } else {
        await waitFor(phase.deadline, "平台尚未显示绿色完成圆点或普通结束通知。请检查此分集。");
      }
    } else if (endedOnPage || (video?.ended && !list.current.completed)) {
      const ending = { kind: "ending", episode: list.current.id, documentStarted, deadline: Date.now() + TIMEOUT };
      await save("running", ending, undefined, "save", "收到视频自然结束事件",
        playedOnPage ? "本页已验证真实播放" : "等待平台确认完成");
      checkAgain(ending.deadline);
    } else if (list.current.completed) {
      await nextEpisode(list);
    } else if (phase?.kind === "watchdog") {
      await watchPlayback(list);
    } else {
      if (userPaused) return;
      await playCurrent(list);
      if (playedOnPage && state.phase?.kind === "playing" && state.phase.episode === list.current.id) {
        await watchPlayback(list);
      }
    }
  }

  function schedule() {
    if (scanTimer !== undefined || inactive ||
        (state?.mode !== "running" && !legacyCheckpoint() && !observesManualPlayback())) return;
    scanTimer = setTimeout(() => {
      scanTimer = undefined;
      void enqueue(reconcile).catch((error) => {
        holdRequested = true;
        console.warn("北化课程连续播放助手", error.message);
      });
    }, 80);
  }

  function isRelevantMutation({ target, addedNodes, removedNodes, type }) {
    const element = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
    const wrapper = element?.closest(dom.overlayRoots);
    if (element === element?.ownerDocument?.body || element?.closest(watchedContext) ||
        (wrapper && isFullscreenOverlay(wrapper))) return true;
    if (type === "attributes") return Boolean(element?.matches(dom.watchedControls));
    return [...addedNodes, ...removedNodes].some((node) => node.nodeType === Node.ELEMENT_NODE &&
      (node.matches(watchedNodes) || node.querySelector(watchedDescendants)));
  }

  async function command(action) {
    if (["pause", "stop"].includes(action)) {
      if (state) await save(action === "pause" ? "paused" : "stopped", action === "pause" ? state.phase : null,
        undefined, "save", action === "pause" ? "用户暂停" : "用户停止");
      updateMedia();
      if (video && !video.paused) video.pause();
    } else if (action === "start" || action === "resume") {
      if (!playlist().ready) throw new Error("播放列表尚未就绪。");
      if (action === "resume" && !["paused", "blocked"].includes(state?.mode)) {
        throw new Error("当前状态不能恢复。");
      }
      const current = playlist().current;
      const previous = state?.phase;
      const keepCheckpoint = previous?.kind === "checkpointAuto" && pageDialog()?.kind === "checkpoint";
      const phase = action === "resume" && previous?.episode === current.id &&
        (["ack", "ending"].includes(previous.kind) || keepCheckpoint)
        ? { ...previous, deadline: Date.now() + LOAD_TIMEOUT, dismissDeadline: Date.now() + DISMISS_TIMEOUT }
        : { kind: "ready", began: Date.now() };
      await save("running", phase, action === "start" ? "" : state.error,
        action === "start" ? "start" : "save", action === "start" ? "用户启动" : "用户恢复");
      holdRequested = false;
      pendingSwitch = undefined;
      suspendWatchdog();
      userPaused = false;
      buffering = false;
      pauseIntentUntil = -Infinity;
      recoveryReloadNeeded = false;
      recoveryFromThisDocument = false;
      playedOnPage = false;
      playAttempt = null;
      bookmarkDeadline = undefined;
      returnRequested = false;
      progressSample = null;
      progressWait = null;
      nativePauseNoted = false;
      trustedManualPhase = undefined;
      speedRequest = null;
      schedule();
    }
    return { status: status() };
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === "setMutedPlayback" && typeof message.enabled === "boolean") {
      muteRevision++;
      mutedPlayback = message.enabled;
      const currentVideo = platform.media();
      if (currentVideo) currentVideo.muted = mutedPlayback;
      respond({ applied: Boolean(currentVideo) });
      return false;
    }
    if (message?.type === "healthCheck") {
      const learningPage = globalThis.buctRoutes.read(location.href)?.type === "player";
      if (learningPage) schedule();
      respond({ learningPage });
      return false;
    }
    if (message?.type === "inspect") { respond({ status: status() }); return false; }
    if (message?.type !== "command") return false;
    if (["pause", "stop"].includes(message.action)) {
      holdRequested = true;
      actionDelay.cancel();
      suspendWatchdog();
    }
    enqueue(() => command(message.action))
      .then(respond, (error) => respond({ error: error.message, status: status() }));
    return true;
  });

  function notePauseIntent(event) {
    if (!event.isTrusted || !video || video.paused) return;
    const nativeControl = event.target?.closest?.(playbackInputs);
    const keyboardPause = ["MediaPause", "MediaPlayPause"].includes(event.key) ||
      ([" ", "k", "K"].includes(event.key) && !event.target?.isContentEditable &&
        !event.target?.closest?.("input, textarea, select, [contenteditable]"));
    if (nativeControl || keyboardPause) {
      pauseIntentUntil = performance.now() + 1_500;
      suspendWatchdog();
      schedule();
    }
  }

  function manualClick(event) {
    notePauseIntent(event);
    if (!event.isTrusted || holdRequested || state?.mode !== "blocked") return;
    const phase = state.phase;
    if (!["checkpoint", "manualPlay"].includes(phase?.kind)) return;
    const dialog = pageDialog();
    const control = dialog?.kind === "checkpoint" ? dialog.button : platform.playControl()?.button;
    if (phase.kind === "checkpoint" && dialog?.kind !== "checkpoint") return;
    if (!control?.contains(event.target)) return;
    trustedManualPhase = phase;
    void enqueue(async () => {
      if (holdRequested || state?.mode !== "blocked" || state.phase !== phase ||
          playlist().current?.id !== phase.episode) return;
      await record("检测到本人操作", phase.kind === "checkpoint" ? "平台继续学习按键" : "播放器原生播放按键",
        { module: phase.kind === "checkpoint" ? "平台本人确认" : "播放启动" });
      playedOnPage = false;
      progressSample = null;
      progressWait = null;
      schedule();
    }).catch(console.warn);
  }

  const observer = new MutationObserver((changes) => {
    if (!changes.some(isRelevantMutation)) return;
    if (watchdogTimer !== undefined && pageDialog()) suspendWatchdog();
    schedule();
  });

  function syncObservers() {
    const documents = platform.playerDocuments();
    if (documents.length === observedDocuments.length &&
        documents.every((owner, index) => owner === observedDocuments[index])) return;
    observer.disconnect();
    for (const owner of observedDocuments) {
      owner.removeEventListener("click", manualClick, true);
      owner.removeEventListener("pointerdown", notePauseIntent, true);
      owner.removeEventListener("keydown", notePauseIntent, true);
      owner.removeEventListener("load", schedule, true);
    }
    observedDocuments = documents;
    for (const owner of documents) {
      owner.addEventListener("click", manualClick, true);
      owner.addEventListener("pointerdown", notePauseIntent, true);
      owner.addEventListener("keydown", notePauseIntent, true);
      owner.addEventListener("load", schedule, true);
      if (!owner.documentElement) continue;
      observer.observe(owner.documentElement, {
        childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ["class", "style", "hidden", "open", "aria-hidden", "aria-modal", "aria-disabled", "disabled"]
      });
    }
  }

  syncObservers();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) actionDelay.cancel();
    suspendWatchdog();
    if (state?.mode === "running") task.sendVisibility(document.hidden);
    schedule();
  });
  window.addEventListener("load", schedule);
  window.addEventListener("pagehide", () => {
    inactive = true;
    actionDelay.cancel();
    clearTimeout(deadlineTimer);
    suspendWatchdog();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      inactive = false;
      void enqueue(attach).then(schedule).catch(console.warn);
    }
  });
  void enqueue(attach).then(schedule).catch(console.warn);
})();
