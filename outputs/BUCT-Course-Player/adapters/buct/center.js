"use strict";

(() => {
  const route = globalThis.buctRoutes.read(location.href);
  if (route?.type !== "center" || globalThis.buctCourseCenter) return;
  globalThis.buctCourseCenter = true;
  const { center: dom, labels, text, findOne, availableLink } = globalThis.buctDom;
  const task = globalThis.courseFlowTask;
  const navigationPolicy = globalThis.buctNavigation;
  const pageKey = navigationPolicy.pageKey(route);
  const interaction = globalThis.courseFlowInteraction;
  const actionDelay = interaction.actionDelay();

  const SCAN_LIMIT = 12_000;
  const OPEN_LIMIT = 18_000;
  const verifyDelays = [5_000, 15_000, 30_000];
  let state;
  let attached = false;
  let draft;
  let queue = Promise.resolve();
  let hold = false;
  let hiddenByNavigation = false;
  let timer;
  let opening;
  let recheckPending = false;
  let scanUntil = Date.now() + SCAN_LIMIT;

  function scan() {
    const list = document.querySelector(dom.list);
    const candidates = [...(list?.querySelectorAll(dom.cards) ?? [])].map((card) => {
      const cover = card.querySelector(dom.cover);
      const start = findOne(card, dom.start);
      const title = text(cover?.querySelector(dom.title));
      const number = text(cover?.querySelector(dom.number));
      const counts = [...card.querySelectorAll(dom.counts)].map(text);
      const required = Number(counts.map((value) => value.match(dom.requiredCount)?.[1]).find(Boolean));
      const completed = Number(counts.map((value) => value.match(dom.completedCount)?.[1]).find(Boolean));
      const address = start?.getAttribute("url") || start?.getAttribute("href");
      const catalog = address ? globalThis.buctRoutes.read(address, location.href) : null;
      const coverRoute = globalThis.buctRoutes.read(cover?.href);
      const valid = Boolean(title && number && availableLink(start) && text(start) === labels.startLearning &&
        ["", "_self"].includes(start?.target ?? "") && catalog?.type === "catalog" &&
        catalog.stage === route.stage && catalog.page === 1 && !catalog.required && catalog.key === coverRoute?.key &&
        Number.isSafeInteger(required) && Number.isSafeInteger(completed) && completed >= 0 && completed <= required);
      return { valid, start, catalog, lesson: coverRoute?.lesson, name: number + " · " + title, required, completed };
    });
    const ready = text(document.querySelector(dom.heading)) === labels.courseCenter && candidates.some((card) => card.lesson);
    const cards = task.scanCards(candidates, (card) => card.lesson);
    return { ready, cards, candidates, skipped: candidates.length - cards.length };
  }

  function status() {
    const { ready, cards, skipped } = scan();
    const complete = cards.filter((card) => card.completed === card.required).length;
    return {
      view: "center", course: labels.courseCenter, episode: state?.center?.target?.name ?? draft?.name ?? "必修课件",
      ready: ready && attached, completed: ready ? complete : null, remaining: ready ? cards.length - complete : null,
      skipped: task.countSkipped(state, pageKey, ready ? skipped : undefined),
      rates: [], mode: state?.mode ?? (draft ? "paused" : "idle"), error: state?.error ?? "",
      restUntil: task.restUntil(state), phase: state?.phase?.kind,
      detail: draft && !state ? "可从网页最新完成状态恢复" : "按必读课件完成数核验课程"
    };
  }

  function enqueue(operation) {
    const pending = queue.then(operation);
    queue = pending.catch(() => {});
    return pending;
  }

  async function attach() {
    const result = await chrome.runtime.sendMessage({ type: "attach", hidden: document.hidden });
    if (!result || result.error) throw new Error(result?.error ?? "课程中心暂未连接后台。");
    state = result.state;
    draft = result.draft;
    attached = true;
  }

  async function save(mode, phase, event, detail, error = "", type = "save", snapshot) {
    const result = await chrome.runtime.sendMessage({ type, revision: state?.revision,
      state: { mode, phase, error }, entry: { event, detail, course: state?.center?.target?.name,
        module: "课程中心", state: mode + "/" + (phase?.kind ?? ""), retry: error ? "处理后在课程中心恢复" : undefined,
        snapshot } });
    if (!result || result.error) throw new Error(result?.error ?? "课程中心的运行状态未保存。");
    state = result.state;
    draft = null;
  }

  const allow = () => !hold && !document.hidden && !hiddenByNavigation;

  function schedule(delay = 100) {
    if (!allow() || state?.mode !== "running") return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      void enqueue(reconcile).catch((error) => { hold = true; console.warn("北化 · 课程中心", error.message); });
    }, Math.max(delay, 0));
  }

  async function block(reason, details) {
    const snapshot = globalThis.buctDiagnostics.snapshot({ pathname: location.pathname, hidden: document.hidden,
      dialog: document.querySelector(globalThis.buctDom.player.dialogs) ? "unknown" : "none",
      dom: { center: Boolean(document.querySelector(dom.list)), heading: Boolean(document.querySelector(dom.heading)), cards: scan().candidates.length > 0 } });
    await save("blocked", state.phase, "课程中心连播暂停", [reason, details].filter(Boolean).join(" · "), reason, "save", snapshot);
  }

  async function open(card, retries = 0) {
    const phase = { kind: "centerOpen", href: card.catalog.url, name: card.name, required: card.required, retries };
    opening = { deadline: 0, availableUntil: Date.now() + OPEN_LIMIT };
    await save("running", phase, retries ? "课程入口重试一次" : "已选定下一门课的开始学习入口",
      card.name + " · 必读课件 " + card.completed + "/" + card.required);
    if (allow()) await launch(card);
  }

  async function launch(card) {
    if (!interaction.inView(card.start)) card.start.scrollIntoView?.({ block: "center", inline: "nearest" });
    if (!await actionDelay.wait() || !allow() || state?.mode !== "running" || task.restUntil(state)) return;
    const latest = scan();
    if (!latest.ready || !latest.cards.some((candidate) => candidate.start === card.start &&
        candidate.catalog.url === state.phase.href && candidate.completed < candidate.required) ||
        !interaction.inView(card.start)) {
      if (Date.now() >= opening.availableUntil) await block("开始学习按钮不可用或已被遮挡。请检查网页后重试。");
      else schedule();
      return;
    }
    opening.deadline = Date.now() + OPEN_LIMIT;
    card.start.click();
    schedule(OPEN_LIMIT);
  }

  async function waitForCount(phase, course) {
    const detail = course.name + " · " + course.completed + "/" + course.required;
    if (phase.kind === "centerReturn") {
      await save("running", { kind: "centerVerify", recheckCount: 0, refreshAt: Date.now() + verifyDelays[0] },
        "等待课程中心更新必读课件状态", detail);
      schedule(verifyDelays[0]);
      return;
    }
    const count = phase.recheckCount ?? 0;
    if (recheckPending) {
      if (allow()) {
        recheckPending = false;
        location.reload();
      }
    } else if (count >= verifyDelays.length) {
      await block("课程中心重查 3 次后仍未标记本门必读课件全部完成。", detail);
    } else if (Date.now() < phase.refreshAt) {
      schedule(phase.refreshAt - Date.now());
    } else {
      const next = count + 1;
      await save("running", { kind: "centerVerify", recheckCount: next, refreshAt: Date.now() + (verifyDelays[next] ?? 0) },
        "重新加载课程中心核验", `${detail} · 第 ${next}/${verifyDelays.length} 次`);
      if (allow()) location.reload();
      else recheckPending = true;
    }
  }

  async function reconcile() {
    if (!allow() || state?.mode !== "running") return;
    const rest = task.restUntil(state);
    if (rest) { schedule(rest - Date.now()); return; }
    const phase = state.phase;
    const { ready, cards, candidates, skipped } = scan();
    if (!ready) {
      if (Date.now() >= scanUntil) await block("未能核对课程中心的卡片和必读课件数量。", "等待页面结构，12 秒");
      else schedule(scanUntil - Date.now());
      return;
    }
    state = await task.persistSkips(state, pageKey, skipped);
    if (!allow()) return;
    if (phase?.kind === "centerOpen") {
      if (opening?.deadline) {
        if (Date.now() >= opening.deadline) await block("已点击开始学习，课程页面未打开。请检查网页是否有提示。", "导航等待 18 秒");
        else schedule(opening.deadline - Date.now());
        return;
      }
      const target = cards.find(({ catalog }) => catalog.url === phase.href);
      if (!target || target.required !== phase.required || target.completed === target.required) {
        await block("待进入课程的必读课件状态已变化。请核对后恢复。");
      } else if (opening) await launch(target);
      else if (!phase.retries) await open(target, 1);
      else await block("刷新后仍未能进入目标课程。请检查后恢复。", "已重试 1 次");
      return;
    }
    if (["centerReturn", "centerVerify"].includes(phase?.kind)) {
      const previous = state.center?.target;
      const course = cards.find(({ catalog }) => catalog.lesson === previous?.lesson);
      if (!course && previous && candidates.some((card) => card.lesson === previous.lesson)) {
        await save("running", { kind: "centerReady" }, "返回后课程卡片不可用", previous.name + " · 留待人工核对");
      } else if (!course || course.required !== previous.required) {
        await block("返回后课程卡片或必读课件数量已变化。请核对后恢复。");
        return;
      } else if (course.completed === course.required) {
        await save("running", { kind: "centerReady", verified: true, hasNext: Boolean(nextCourse(cards)) }, "已返回课程中心并核验本门课",
          course.name + " · 必读课件 " + course.completed + "/" + course.required);
      } else if (navigationPolicy.catalogHasSkips(state)) {
        await save("running", { kind: "centerReady", deferLesson: previous.lesson },
          "本门课有跳过项待核对", course.name + " · 继续扫描其他课程");
      } else {
        await waitForCount(phase, course);
        return;
      }
      recheckPending = false;
      if (!allow()) return;
      const startedRest = task.restUntil(state);
      if (startedRest) { schedule(startedRest - Date.now()); return; }
    } else if (phase?.kind !== "centerReady") {
      await block("当前课程中途返回了课程中心。恢复时将按网页状态重新核验。");
      return;
    }
    const next = nextCourse(cards);
    const pending = task.countSkipped(state, pageKey, skipped);
    if (next) await open(next);
    else if (pending) await block(`本轮还有 ${pending} 项已跳过，待人工核对。`);
    else await save("finished", null, "课程中心的必读课件全部核验完成", "已核对本页 " + cards.length + " 门课程");
  }

  function nextCourse(cards) {
    return cards.find(({ required, completed, lesson }) => completed < required && !state.center?.deferred?.includes(lesson));
  }

  async function command(action) {
    if (action === "skipRest") {
      state = await task.skipRest(state);
      schedule();
    } else if (action === "stop" && !state && draft) {
      const result = await chrome.runtime.sendMessage({ type: "discardCenterDraft" });
      if (!result?.discarded) throw new Error(result?.error ?? "未能清除本地待恢复任务。");
      draft = null;
    } else if (["pause", "stop"].includes(action) && state) {
      await save(action === "pause" ? "paused" : "stopped", action === "pause" ? state.phase : null,
        action === "pause" ? "用户暂停课程中心连播" : "用户停止课程中心连播");
    } else if (["start", "resume"].includes(action)) {
      if (!scan().ready) throw new Error("课程中心列表尚未核验。");
      if (action === "resume" && !draft && !["paused", "blocked"].includes(state?.mode)) throw new Error("当前没有可恢复的任务。");
      const phase = action === "resume" && state?.phase?.kind === "centerVerify"
        ? { kind: "centerVerify", recheckCount: 0, refreshAt: Date.now() + verifyDelays[0] }
        : { kind: "centerReady", resetReview: action === "resume" };
      await save("running", phase, action === "start" ? "用户启动课程中心连播" : "用户恢复课程中心连播",
        "使用当前课程中心网页的完成数量", "", state && action === "resume" ? "save" : "start");
      opening = undefined;
      recheckPending = false;
      hold = false;
      scanUntil = Date.now() + SCAN_LIMIT;
      schedule();
    }
    return { status: status() };
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === "healthCheck") {
      const learningPage = globalThis.buctRoutes.read(location.href)?.type === "center";
      if (learningPage) schedule();
      respond({ learningPage });
      return false;
    }
    if (message?.type === "inspect") { respond({ status: status() }); return false; }
    if (message?.type !== "command") return false;
    if (["pause", "stop"].includes(message.action)) { hold = true; actionDelay.cancel(); }
    enqueue(() => command(message.action))
      .then(respond, (error) => respond({ error: error.message, status: status() }));
    return true;
  });
  const list = document.querySelector(dom.root);
  if (list) new MutationObserver(() => schedule()).observe(list, { childList: true, subtree: true, characterData: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) actionDelay.cancel();
    if (state?.mode === "running") task.sendVisibility(document.hidden);
    schedule();
  });
  window.addEventListener("pagehide", () => { hiddenByNavigation = true; actionDelay.cancel(); });
  window.addEventListener("pageshow", ({ persisted }) => {
    if (!persisted) return;
    hiddenByNavigation = false;
    opening = undefined;
    scanUntil = Date.now() + SCAN_LIMIT;
    void enqueue(attach).then(() => schedule()).catch(console.warn);
  });
  void enqueue(attach).then(() => schedule()).catch(console.warn);
})();
