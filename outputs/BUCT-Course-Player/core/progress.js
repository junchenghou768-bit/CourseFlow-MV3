"use strict";

// Advance only on consecutive, plausible media-clock samples.
globalThis.courseFlowSampleProgress = (sample, media, now) => {
  const { currentTime, playbackRate, paused, seeking, ended, readyState } = media;
  if (paused || seeking || ended || readyState < 2 || !Number.isFinite(currentTime)) return null;
  const initial = { from: currentTime, time: currentTime, start: now, now, advances: 0 };
  if (!sample) return initial;
  const elapsed = (now - sample.now) / 1000;
  if (elapsed < 0.20) return sample;
  const advance = currentTime - sample.time;
  if (elapsed > 2 || advance < 0 || advance > elapsed * Math.max(1, playbackRate) + 0.35) return initial;
  if (advance < 0.10) return elapsed >= 0.8 ? initial : sample;
  return { ...sample, time: currentTime, now, advances: sample.advances + 1 };
};
