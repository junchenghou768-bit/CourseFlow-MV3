"use strict";

globalThis.courseFlowMedia = (() => {
  function confirmed(sample) {
    return Boolean(sample && sample.advances >= 2 && sample.time - sample.from >= 0.38);
  }

  function createMute() {
    let enabled = true;
    let revision = 0;
    return Object.freeze({
      revision: () => revision,
      restore(value, requestedRevision) {
        if (requestedRevision === revision && typeof value === "boolean") enabled = value;
      },
      set(video, value) {
        revision++;
        enabled = value;
        if (video) video.muted = enabled;
        return Boolean(video);
      },
      apply(video, running) {
        if (enabled && running && video && !video.muted) video.muted = true;
      }
    });
  }

  return Object.freeze({ confirmed, createMute });
})();
