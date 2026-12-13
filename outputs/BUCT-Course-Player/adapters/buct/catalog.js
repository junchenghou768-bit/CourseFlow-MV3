"use strict";

(() => {
  const route = globalThis.buctRoutes.read(location.href);
  if (route?.type !== "catalog" || globalThis.buctCatalogPlayer) return;
  globalThis.buctCatalogPlayer = true;
  const { catalog: dom, labels, text, findOne, availableLink } = globalThis.buctDom;
  const task = globalThis.courseFlowTask;
  const navigationPolicy = globalThis.buctNavigation;
  const pageKey = navigationPolicy.pageKey(route);

  const LIMIT = 20_000;
  const started = Date.now();
  let state;
  let queue = Promise.resolve();
  let timer;
  let navigation;
  let inactive = false;
  let hold = false;

  function directory() {
    const root = document.querySelector(dom.root);
    const title = text(root?.querySelector(dom.heading));
    const selected = root?.querySelector(dom.selectedFilter);
    const filter = globalThis.buctRoutes.read(selected?.href);
    const requiredLink = findOne(root, dom.requiredFilter);
    const required = availableLink(requiredLink) && text(requiredLink) === labels.required ? requiredLink : null;
    const pageInfo = text(root?.querySelector(dom.pagination)).match(dom.pageCount);
    const pages = Number(pageInfo?.[1]);
    const total = Number(pageInfo?.[2]);
    const candidates = [...(root?.querySelectorAll(dom.cards) ?? [])].map((card) => {
      const link = card.querySelector(dom.link);
      const cover = card.querySelector(dom.cover);
      const destination = globalThis.buctRoutes.read(link?.href);
      const coverRoute = globalThis.buctRoutes.read(cover?.href);
      const marker = cover?.querySelector(dom.completionMark);
      const lectures = Number(text(card.querySelector(dom.metadata)).match(dom.lectureCount)?.[1]);
      const episodes = [...card.querySelectorAll(dom.episodes)];
      const firstPending = episodes.length === lectures && episodes.every((entry) =>
        globalThis.buctRoutes.read(entry.href)?.course === destination?.course)
        ? episodes.find((entry) => !entry.classList.contains(dom.completedEpisodeClass)) : null;
      const name = text(link);
      const valid = Boolean(name && availableLink(link) && destination?.type === "player" && destination.kind === "video" &&
        destination.stage === route.stage && destination.course === coverRoute?.course &&
        Number.isSafeInteger(lectures) && lectures > 0 && (!marker || text(marker) === labels.completed));
      return {
        valid, name, lectures, href: availableLink(firstPending) ? firstPending.href : destination?.url, course: destination?.course,
        required: text(card.querySelector(dom.requiredMark)).replace(/\s/g, "") === labels.required,
        completed: text(marker) === labels.completed || Boolean(state?.catalog?.done.includes(destination?.course))
      };
    });
    const ready = title === labels.catalog && filter?.key === route.key && Boolean(pageInfo) &&
      (total === 0 ? candidates.length === 0 && route.page === 1 :
        candidates.length > 0 && total >= candidates.length && pages >= route.page &&
        (pages !== 1 || total === candidates.length));
    const cards = task.scanCards(candidates, (card) => card.course)
      .filter((card) => !state?.center || !route.required || card.required);
    return { title, cards, pages, total, ready, required, skipped: candidates.length - cards.length };
  }

  function status() {
    const { title, cards, ready, skipped } = directory();
    const completed = cards.filter((card) => card.completed).length;
    return {
      view: "catalog",
      ready, course: title || labels.catalog,
      episode: [state?.center?.target?.name, (route.required ? labels.required : "全部") + " · 第 " + route.page + " 页"]
        .filter(Boolean).join(" · "),
      completed: ready ? completed : null, remaining: ready ? cards.length - completed : null,
      skipped: task.countSkipped(state, pageKey, ready && (!state?.center || route.required) ? skipped : undefined),
      rates: [], mode: state?.mode ?? "idle", error: state?.error ?? "",
      restUntil: task.restUntil(state), phase: state?.phase?.kind,
      detail: "按目录顺序选择未完成课程"
    };
  }

  function enqueue(operation) {
    const pending = queue.then(operation);
    queue = pending.catch(() => {});
    return pending;
  }

  async function attach() {
    const result = await chrome.runtime.sendMessage({ type: "attach", hidden: document.hidden });
    if (!result || result.error) throw new Error(result?.error || "无法连接精品课程目录。");
    state = result.state;
  }

  async function save(mode, phase, name, detail, error = "", type = "save", snapshot) {
    const result = await chrome.runtime.sendMessage({
      type, revision: state?.revision, state: { mode, phase, error },
      entry: { event: name, detail, state: mode + "/" + (phase?.kind ?? ""),
        module: "精品课程目录", course: labels.catalog, retry: error ? "检查目录后可恢复" : undefined, snapshot }
    });
    if (!result || result.error) throw new Error(result?.error || "后台未确认目录状态。");
    state = result.state;
  }

  async function block(message) {
    const root = document.querySelector(dom.root);
    const snapshot = globalThis.buctDiagnostics.snapshot({ pathname: location.pathname, hidden: document.hidden,
      dialog: document.querySelector(globalThis.buctDom.player.dialogs) ? "unknown" : "none",
      dom: { catalog: Boolean(root), heading: Boolean(root?.querySelector(dom.heading)), cards: Boolean(root?.querySelector(dom.cards)) } });
    await save("blocked", state.phase, "目录连播暂停", message, message, "save", snapshot);
  }

  function schedule(delay = 80) {
    if (timer !== undefined || inactive || hold || state?.mode !== "running") return;
    timer = setTimeout(() => {
      timer = undefined;
      void enqueue(reconcile).catch((error) => {
        hold = true;
        console.warn("北化课程连续播放助手 · 精品课程目录", error.message);
      });
    }, delay);
  }

  function scheduleAfterRest(until) {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    schedule(Math.max(0, until - Date.now()));
  }

  async function navigate(phase, event, detail) {
    navigation = { href: phase.href, deadline: 0 };
    await save("running", phase, event, detail);
    attemptNavigation();
  }

  function attemptNavigation() {
    if (inactive || hold || document.hidden) return;
    navigation.deadline = Date.now() + LIMIT;
    location.assign(navigation.href);
    schedule(LIMIT);
  }

  async function reconcile() {
    if (inactive || hold || document.hidden || state?.mode !== "running") return;
    const rest = task.restUntil(state);
    if (rest) { scheduleAfterRest(rest); return; }
    if (navigation) {
      if (!navigation.deadline) attemptNavigation();
      else if (Date.now() >= navigation.deadline) await block("已核对目录入口，但等待目标页面打开超过 20 秒。请检查后恢复。");
      else schedule(navigation.deadline - Date.now());
      return;
    }
    if (state.phase?.kind === "catalogPage" && state.catalog.page !== route.page) {
      await block("已返回到原目录，但目标页面尚未打开。请检查后点击恢复重试。");
      return;
    }
    const list = directory();
    if (!list.ready) {
      if (Date.now() >= started + LIMIT) await block("无法核对这页精品课程的卡片或分讲数量。");
      else schedule(started + LIMIT - Date.now());
      return;
    }
    if (state.center && !route.required) {
      const filter = globalThis.buctRoutes.read(list.required?.href);
      const retry = state.phase?.kind === "centerFilter";
      if (filter?.type !== "catalog" || filter.lesson !== route.lesson || filter.stage !== route.stage ||
          filter.required !== "1" || state.center.target?.lesson !== route.lesson || (retry && state.phase.retried)) {
        await block("未能核对或打开本门课的原生必修筛选。");
        return;
      }
      await navigate({ kind: "centerFilter", href: filter.url, retried: retry }, "已选定本门课的必修筛选", state.center.target.name);
      return;
    }
    if (state.center && list.total !== state.center.target?.required) {
      await block("课程中心和必修目录显示的课件数量或标签不一致。请核对后恢复。");
      return;
    }
    state = await task.persistSkips(state, pageKey, list.skipped);
    if (inactive || hold || document.hidden) return;
    if (state.phase?.kind === "catalogOpen") {
      const previous = state.catalog.target;
      const target = list.cards.find((card) => card.course === previous?.course && !card.completed);
      if (!target || target.lectures !== previous.lectures || state.phase.retried) {
        await block("已返回目录，当前课件无法安全重开。请检查后点击恢复。");
        return;
      }
      await navigate({ kind: "catalogOpen", href: target.href, lectures: target.lectures, name: target.name, retried: true },
        "已重新核对课件入口并重试一次", target.name);
      return;
    }
    if (state.phase?.kind === "catalogReturn") {
      const previous = state.catalog.target;
      if (!previous || !list.cards.some((card) => card.course === previous.course && card.completed)) {
        await block("返回的目录缺少刚完成的课程。请核对后恢复。");
        return;
      }
      const hasNext = list.cards.some((card) => !card.completed) || route.page < list.pages;
      await save("running", { kind: "catalogReady", hasNext }, "已返回原精品课程目录", previous.name);
      if (hold || inactive || document.hidden) return;
      const startedRest = task.restUntil(state);
      if (startedRest) { scheduleAfterRest(startedRest); return; }
    }

    const next = list.cards.find((card) => !card.completed);
    if (next) {
      await navigate({ kind: "catalogOpen", href: next.href, lectures: next.lectures, name: next.name },
        "已选定目录中的下一门未完成课程", next.name);
    } else if (route.page < list.pages) {
      const href = globalThis.buctRoutes.directoryUrl(route, route.page + 1);
      await navigate({ kind: "catalogPage", href }, "已选定同目录下一页", "第 " + (route.page + 1) + " 页");
    } else if (state.center) {
      const review = navigationPolicy.catalogHasSkips(state);
      await navigate({ kind: "centerReturn", href: state.center.url },
        review ? "本门课件有跳过项，返回课程中心" : "本门课件已核验，返回课程中心复核", state.center.target.name);
    } else if (task.countSkipped(state)) {
      await block(`本轮还有 ${task.countSkipped(state)} 项已跳过，待人工核对。`);
    } else {
      await save("finished", null, "精品课程目录已完成", "当前筛选范围已到最后一页");
    }
  }

  async function command(action) {
    if (action === "skipRest") {
      state = await task.skipRest(state);
      scheduleAfterRest(Date.now());
    } else if (["pause", "stop"].includes(action) && state) {
      await save(action === "pause" ? "paused" : "stopped", action === "pause" ? state.phase : null,
        action === "pause" ? "用户暂停目录连播" : "用户停止目录连播");
    } else if (["start", "resume"].includes(action)) {
      if (!directory().ready) throw new Error("精品课程目录尚未就绪。");
      if (action === "resume" && !["paused", "blocked"].includes(state?.mode)) {
        throw new Error("当前状态不能恢复。");
      }
      await save("running", { kind: "catalogReady" }, action === "start" ? "用户启动目录连播" : "用户恢复目录连播",
        "从当前目录页按顺序播放", "", action === "start" ? "start" : "save");
      navigation = undefined;
      hold = false;
      scheduleAfterRest(Date.now());
    }
    return { status: status() };
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === "healthCheck") {
      const learningPage = globalThis.buctRoutes.read(location.href)?.type === "catalog";
      if (learningPage) schedule();
      respond({ learningPage });
      return false;
    }
    if (!["inspect", "command"].includes(message?.type)) return false;
    if (message.type === "command" && ["pause", "stop"].includes(message.action)) hold = true;
    enqueue(() => message.type === "inspect" ? { status: status() } : command(message.action))
      .then(respond, (error) => respond({ error: error.message, status: status() }));
    return true;
  });

  const observer = new MutationObserver(() => schedule());
  const root = document.querySelector(dom.root);
  if (root) observer.observe(root, { childList: true, subtree: true, characterData: true });
  document.addEventListener("visibilitychange", () => {
    if (state?.mode === "running") task.sendVisibility(document.hidden);
    schedule();
  });
  window.addEventListener("pagehide", () => {
    inactive = true;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      inactive = false;
      navigation = undefined;
      void enqueue(attach).then(() => schedule()).catch(console.warn);
    }
  });
  void enqueue(attach).then(() => schedule()).catch(console.warn);
})();
