"use strict";

const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const test = require("node:test");

const context = vm.createContext({});
vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/core/watchdog.js", "utf8"), context);
const { create, interval, stallLimit } = context.courseFlowWatchdog;

test("the watchdog requires four observed 15-second intervals without advancement", () => {
  const watchdog = create();
  assert.equal(interval, 15_000);
  for (const elapsed of [0, 15_000, 30_000, 45_000]) {
    assert.equal(watchdog.sample(elapsed, 5).stalledFor, elapsed);
    assert.ok(elapsed < stallLimit);
  }
  assert.equal(watchdog.sample(60_000, 5).stalledFor, stallLimit);
});

test("an early probe cannot advance observation and movement starts a new measurement", () => {
  const watchdog = create();
  assert.equal(watchdog.sample(0, 0).stalledFor, 0);
  assert.equal(watchdog.sample(2000, 0).nextIn, 13_000);
  assert.equal(watchdog.sample(15_000, 0).stalledFor, 15_000);
  assert.equal(watchdog.sample(30_000, 10).stalledFor, 0);
  assert.equal(watchdog.sample(45_000, 10).stalledFor, 15_000);
});

test("unobserved gaps, missing media positions and explicit interruptions reset the clock", () => {
  const watchdog = create();
  watchdog.sample(0, 5);
  watchdog.sample(15_000, 5);
  assert.equal(watchdog.sample(120_000, 5).stalledFor, 0);
  assert.equal(watchdog.sample(135_000, 5).stalledFor, 15_000);
  watchdog.reset();
  assert.equal(watchdog.sample(150_000, 5).stalledFor, 0);
  assert.equal(watchdog.sample(165_000, NaN).stalledFor, 0);
  assert.equal(watchdog.sample(180_000, 5).stalledFor, 0);
});
