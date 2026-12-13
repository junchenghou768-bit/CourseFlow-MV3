"use strict";

globalThis.courseFlowTask = (() => {
  const hiddenLimit = 120_000;
  const hiddenAdvice = "建议将课程页拖出为独立窗口保持前台";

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

  function countSkipped(state, key, pageCount) {
    const pages = state?.skippedPages ?? {};
    const total = Object.values(pages).reduce((sum, count) => sum + count, 0);
    return key && pageCount !== undefined ? total - (pages[key] ?? 0) + pageCount : total;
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

  async function persistSkips(state, key, count) {
    if ((state.skippedPages?.[key] ?? 0) === count) return state;
    const response = await chrome.runtime.sendMessage({ type: "skipped", count, revision: state.revision });
    if (!response?.state || response.error) throw new Error(response?.error ?? "无法保存跳过项。");
    return response.state;
  }

  async function skipRest(state) {
    const result = await chrome.runtime.sendMessage({ type: "skipRest", revision: state?.revision });
    if (!result?.state || result.error) throw new Error(result?.error ?? "无法跳过当前休息。");
    return result.state;
  }

  return Object.freeze({ hiddenAdvice, countSkipped, scanCards, hiddenWarning, sendVisibility, persistSkips,
    restSettings, restUntil, afterCourse, skipRest });
})();
