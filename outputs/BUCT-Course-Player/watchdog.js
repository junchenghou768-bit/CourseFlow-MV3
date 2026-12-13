"use strict";

globalThis.buctPlaybackWatchdog = (() => {
  const interval = 15_000;
  const stallLimit = 60_000;

  function create() {
    let last;
    let lastMovement;

    function reset() {
      last = undefined;
      lastMovement = undefined;
    }

    function sample(now, position) {
      if (!Number.isFinite(position)) {
        reset();
        return { stalledFor: 0, nextIn: interval };
      }
      const elapsed = last ? now - last.at : Infinity;
      // A suspended machine or throttled page cannot establish continuous observation.
      if (elapsed < 0 || elapsed > interval * 2) reset();
      if (last && elapsed < interval) return { stalledFor: last.at - lastMovement, nextIn: interval - elapsed };
      if (!last || position !== last.position) lastMovement = now;
      last = { at: now, position };
      return { stalledFor: now - lastMovement, nextIn: interval };
    }

    return { reset, sample };
  }

  return Object.freeze({ create, interval, stallLimit });
})();
