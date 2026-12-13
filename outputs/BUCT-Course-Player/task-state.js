"use strict";

globalThis.buctTaskState = (() => {
  const mutedPreference = "buctMutedAutoplayRetry";
  const hiddenLimit = 120_000;
  const hiddenAdvice = "建议将课程页拖出为独立窗口保持前台";
  const restPreference = "buctCourseRest";

  function humanDelay(minMs = 1200, maxMs = 3200, signal) {
    if (signal?.aborted) return Promise.resolve(false);
    const delay = minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
    if (delay === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", cancel);
        resolve(true);
      }, delay);
      function cancel() {
        clearTimeout(timer);
        resolve(false);
      }
      signal?.addEventListener("abort", cancel, { once: true });
    });
  }

  function actionDelay(timing = humanDelay) {
    let pending;
    return {
      async wait() {
        const controller = new AbortController();
        pending = controller;
        try {
          return await timing(undefined, undefined, controller.signal) && !controller.signal.aborted;
        } finally {
          if (pending === controller) pending = undefined;
        }
      },
      cancel() { pending?.abort(); }
    };
  }

  function inView(element) {
    if (!element?.isConnected || !element.getClientRects().length ||
        element.closest("[disabled], [aria-disabled='true'], [inert], [hidden], .disabled")) return false;
    const owner = element.ownerDocument;
    const style = owner.defaultView?.getComputedStyle(element);
    if (!style || style.visibility !== "visible" || style.display === "none" || Number(style.opacity) === 0) return false;
    const rect = element.getBoundingClientRect();
    return element.contains(owner.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  }

  function restSettings(value) {
    if (typeof value?.enabled !== "boolean" || !Number.isInteger(value.every) || value.every < 1 || value.every > 50) {
      return { enabled: false, every: 3 };
    }
    return { enabled: value.enabled, every: value.every };
  }

  function restUntil(state, now = Date.now()) {
    return state?.mode === "running" && Number.isFinite(state.restUntil) && state.restUntil > now ? state.restUntil : null;
  }

  function afterCourse(state, settings, hasNext, now = Date.now(), random = Math.random) {
    if (!settings.enabled) return { coursesSinceRest: 0, restUntil: null };
    const count = (Number.isSafeInteger(state.coursesSinceRest) ? state.coursesSinceRest : 0) + 1;
    return hasNext && count >= settings.every
      ? { coursesSinceRest: 0, restUntil: now + 60_000 + Math.floor(random() * 120_001) }
      : { coursesSinceRest: count, restUntil: null };
  }

  function pageKey(route) {
    if (route?.type === "center") return "center:" + route.stage;
    if (route?.type === "catalog") return "catalog:" + route.key + ":" + route.page;
    return null;
  }

  function countSkipped(state, route, pageCount) {
    const pages = state?.skippedPages ?? {};
    const total = Object.values(pages).reduce((sum, count) => sum + count, 0);
    const key = pageKey(route);
    return key && pageCount !== undefined ? total - (pages[key] ?? 0) + pageCount : total;
  }

  function catalogHasSkips(state) {
    const key = state?.catalog?.key;
    return Boolean(key && Object.entries(state.skippedPages ?? {}).some(([page, count]) =>
      count > 0 && page.startsWith("catalog:" + key + ":")));
  }

  function scanCards(cards, identity) {
    const counts = new Map();
    for (const card of cards) {
      const id = identity(card);
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return cards.filter((card) => card.valid && counts.get(identity(card)) === 1);
  }

  function hiddenWarning(state, now = Date.now()) {
    return state?.mode === "running" && Number.isFinite(state.hiddenSince) && now - state.hiddenSince >= hiddenLimit;
  }

  function sendVisibility(hidden) {
    void chrome.runtime.sendMessage({ type: "visibility", hidden }).catch(console.warn);
  }

  async function persistSkips(state, route, count) {
    if ((state.skippedPages?.[pageKey(route)] ?? 0) === count) return state;
    const response = await chrome.runtime.sendMessage({ type: "skipped", count, revision: state.revision });
    if (!response?.state || response.error) throw new Error(response?.error ?? "无法保存跳过项。");
    return response.state;
  }

  async function skipRest(state) {
    const result = await chrome.runtime.sendMessage({ type: "skipRest", revision: state?.revision });
    if (!result?.state || result.error) throw new Error(result?.error ?? "无法跳过当前休息。");
    return result.state;
  }

  return Object.freeze({ mutedPreference, hiddenAdvice, pageKey, countSkipped, catalogHasSkips,
    scanCards, hiddenWarning, sendVisibility, persistSkips, humanDelay, actionDelay, inView,
    restPreference, restSettings, restUntil, afterCourse, skipRest });
})();
