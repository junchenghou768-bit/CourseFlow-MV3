"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const test = require("node:test");

const context = vm.createContext({});
vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/core/progress.js", "utf8"), context);
const step = context.courseFlowSampleProgress;
const media = (currentTime, flags = {}) => ({
  currentTime, paused: false, seeking: false, ended: false, readyState: 4, playbackRate: 1, ...flags
});
test("two plausible increases confirm running media", () => {
  let series = step(null, media(587.16), 1000);
  series = step(series, media(587.39), 1250);
  assert.equal(series.advances, 1);
  series = step(series, media(587.78), 1620);
  assert.equal(series.advances, 2);
  assert.ok(series.time - series.from >= 0.38);
});
test("an unpaused flag with unchanged time does not confirm playback", () => {
  let series = step(null, media(3), 1000);
  for (let now = 1300; now <= 7000; now += 300) series = step(series, media(3), now);
  assert.equal(series.advances, 0);
});
test("jumps, a seek, pauses, end and an unready player cannot count as progress", () => {
  let series = step(null, media(4), 1000);
  series = step(series, media(300), 1300);
  assert.equal(series.advances, 0);
  assert.equal(step(series, media(301, { seeking: true }), 2300), null);
  assert.equal(step(series, media(301, { paused: true }), 2300), null);
  assert.equal(step(series, media(301, { ended: true }), 2300), null);
  assert.equal(step(series, media(301, { readyState: 1 }), 2300), null);
});

