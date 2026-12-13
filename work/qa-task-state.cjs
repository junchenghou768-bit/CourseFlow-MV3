"use strict";

const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const test = require("node:test");

const context = vm.createContext({});
vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/core/task-state.js", "utf8"), context);
vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/core/interaction.js", "utf8"), context);
vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/navigation.js", "utf8"), context);
const task = context.courseFlowTask;
const interaction = context.courseFlowInteraction;
const navigation = context.buctNavigation;

test("duplicate course identities are excluded as ambiguous even if one duplicate looks valid", () => {
  const cards = [{ id: "a", valid: true }, { id: "b", valid: true }, { id: "a", valid: false }, { valid: false }];
  assert.deepEqual(Array.from(task.scanCards(cards, ({ id }) => id)), [cards[1]]);
});

test("skip totals replace a page's old count and detect the affected course only", () => {
  const route = { type: "catalog", key: "657/69/1", page: 2 };
  const state = { catalog: { key: route.key }, skippedPages: { "catalog:657/69/1:1": 2, "catalog:657/69/1:2": 1, "center:69": 3 } };
  assert.equal(task.countSkipped(state), 6);
  assert.equal(task.countSkipped(state, navigation.pageKey(route), 0), 5);
  assert.ok(navigation.catalogHasSkips(state));
  assert.ok(!navigation.catalogHasSkips({ ...state, catalog: { key: "658/69/1" } }));
});

test("a hidden reminder requires a running session and two full minutes", () => {
  const hidden = { mode: "running", hiddenSince: 1000 };
  assert.equal(task.hiddenWarning(hidden, 120_999), false);
  assert.equal(task.hiddenWarning(hidden, 121_000), true);
  assert.equal(task.hiddenWarning({ ...hidden, mode: "paused" }, 200_000), false);
  assert.equal(task.hiddenWarning({ ...hidden, hiddenSince: null }, 200_000), false);
});

test("zero-ms timing can be injected and cancellation settles an outstanding delay immediately", async () => {
  let timer;
  let waitMs;
  const isolated = vm.createContext({ AbortController,
    setTimeout(callback, ms) { timer = callback; waitMs = ms; return 1; },
    clearTimeout() { timer = null; }
  });
  vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/core/interaction.js", "utf8"), isolated);
  const timing = isolated.courseFlowInteraction;
  assert.equal(await timing.humanDelay(0, 0), true);
  const delay = timing.actionDelay();
  const pending = delay.wait();
  assert.ok(waitMs >= 1200 && waitMs <= 3200);
  delay.cancel();
  assert.equal(timer, null);
  assert.equal(await pending, false);
  const next = delay.wait();
  timer();
  assert.equal(await next, true);
});

test("course actions require a connected, visible, enabled control actually hit at its center", () => {
  let hit;
  const element = { isConnected: true, contains: (node) => node === element, closest: () => null,
    getClientRects: () => [{}], getBoundingClientRect: () => ({ left: 10, top: 10, width: 20, height: 10 }),
    ownerDocument: { defaultView: { getComputedStyle: () => ({ visibility: "visible", display: "block", opacity: "1" }) },
      elementFromPoint(x, y) { assert.equal(x, 20); assert.equal(y, 15); return hit; } } };
  assert.equal(interaction.inView(element), false);
  hit = element;
  assert.equal(interaction.inView(element), true);
  element.isConnected = false;
  assert.equal(interaction.inView(element), false);
});
