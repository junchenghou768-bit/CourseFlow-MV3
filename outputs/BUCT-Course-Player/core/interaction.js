"use strict";

globalThis.courseFlowInteraction = (() => {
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

  function text(element) {
    return (element?.textContent ?? "").replace(/\s+/g, " ").trim();
  }

  // A matching tier owns the result. An ambiguous tier must not select an action.
  function findOne(root, { primary, alternate = [], byText }) {
    if (!root) return null;
    for (const selector of [primary, ...alternate]) {
      const matches = root.querySelectorAll(selector);
      if (matches.length) return matches.length === 1 ? matches[0] : null;
    }
    if (!byText) return null;
    const matches = [...root.querySelectorAll(byText.within)].filter((node) => text(node) === byText.equals);
    return matches.length === 1 ? matches[0] : null;
  }

  function availableLink(link) {
    return Boolean(link && !link.closest?.("[disabled], [aria-disabled='true'], [inert], [hidden], .disabled"));
  }

  return Object.freeze({ humanDelay, actionDelay, inView, text, findOne, availableLink });
})();
