"use strict";

globalThis.courseFlowWatchdog = (() => {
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

  function monitor(wake) {
    const clock = create();
    let timer;

    function pause() {
      clearTimeout(timer);
      timer = undefined;
      clock.reset();
    }

    function schedule(delay = interval) {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        wake();
      }, delay);
    }

    function sample(now, position, step, reloadTimeout) {
      const observation = clock.sample(now, step ? 0 : position);
      if (!step && observation.stalledFor >= stallLimit) return "restart";
      if (step === "restart" && observation.stalledFor >= interval) return "reload";
      if (step === "reload" && observation.stalledFor >= reloadTimeout) return "block";
      schedule(observation.nextIn);
      return null;
    }

    return Object.freeze({ pause, sample, pending: () => timer !== undefined });
  }

  return Object.freeze({ create, monitor, interval, stallLimit });
})();
