"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const root = "outputs/BUCT-Course-Player/";
const scripts = [
  "core/interaction.js", "core/diagnostics.js", "core/task-state.js", "adapters/buct/selectors.js",
  "adapters/buct/diagnostics.js", "adapters/buct/routes.js", "adapters/buct/navigation.js", "adapters/buct/catalog.js"
].map((file) => fs.readFileSync(root + file, "utf8"));
const origin = "https://jjfz.buct.edu.cn";
const directory = origin + "/jjfz/lesson/video?lesson_id=657&required=1&stg=69";
const player = (id, episode) => origin + "/jjfz/play?v_id=" + id + "&r=video&stg=69" + (episode ? "&r_id=" + episode : "");
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function fixture(cards, { initial = null, pages = 1, address = directory } = {}) {
  let state = initial;
  let receive;
  const navigations = [];
  const logs = [];
  const jobs = [];
  const nodes = cards.map((card) => ({
    querySelector(selector) {
      switch (selector) {
        case ":scope > .l_list_right > h2 > a[href]": return { href: player(card.id), textContent: card.name };
        case ":scope > a.lesson1_img[href]": return {
          href: player(card.id),
          querySelector: () => card.completed ? { textContent: "完成" } : null
        };
        case ".l_list_right > .l_list_num": return { textContent: "共" + card.count + "讲 必修" };
        default: return null;
      }
    },
    querySelectorAll: () => (card.episodes || []).map((item) => ({
      href: player(card.id, item.id),
      classList: { contains: () => item.completed }
    }))
  }));
  const catalog = {
    querySelector(selector) {
      switch (selector) {
        case ".lesson1_title h2": return { textContent: "精品课程" };
        case ".lesson1_right a.lesson1_a_cut": return { href: directory };
        case ".lesson1_lists > .pages": return { textContent: "共" + pages + "页，" + (cards.length * pages) + "条记录" };
        default: return null;
      }
    },
    querySelectorAll: () => nodes
  };
  const context = vm.createContext({
    URL,
    location: { href: address, assign: (url) => navigations.push(url) },
    document: { querySelector: () => catalog, hidden: false, addEventListener() {} },
    window: { addEventListener() {} },
    MutationObserver: class { observe() {} },
    setTimeout(fn) { jobs.push(fn); return jobs.length; },
    chrome: {
      runtime: {
        id: "test",
        onMessage: { addListener(fn) { receive = fn; } },
        async sendMessage(request) {
          if (request.type === "attach") return { state };
          if (request.entry) logs.push(request.entry.event);
          state = {
            ...request.state,
            revision: (state?.revision ?? 0) + 1,
            catalog: state?.catalog || { page: 1, done: [], target: null }
          };
          return { state };
        }
      }
    },
    console
  });
  scripts.forEach((script) => vm.runInContext(script, context));
  return {
    command: (action) => new Promise((resolve) => receive({ type: "command", action }, { id: "test" }, resolve)),
    async step() { await flush(); jobs.shift()?.(); await flush(); },
    navigations, logs, state: () => state
  };
}

test("directory startup skips completed cards and opens next single course in order", async () => {
  const site = fixture([{ id: 1, name: "已完成", count: 1, completed: true }, { id: 2, name: "单讲", count: 1 }]);
  assert.equal((await site.command("start")).status.ready, true);
  await site.step();
  assert.deepEqual(site.navigations, [player(2)]);
  assert.equal(site.state().phase.lectures, 1);
});
test("directory with a partially complete group opens the first incomplete episode", async () => {
  const site = fixture([{ id: 2, name: "三讲", count: 3, episodes: [
    { id: 21, completed: true }, { id: 22, completed: false }, { id: 23, completed: false }
  ] }]);
  await site.command("start");
  await site.step();
  assert.deepEqual(site.navigations, [player(2, 22)]);
  assert.equal(site.state().phase.lectures, 3);
});
test("return uses observed completion even if the card badge has not updated yet", async () => {
  const site = fixture([{ id: 2, name: "自然结束的单讲", count: 1 }, { id: 3, name: "下一门", count: 3 }], {
    initial: { mode: "running", phase: { kind: "catalogReturn" }, revision: 3,
      catalog: { page: 1, done: ["2/video/69"], target: { course: "2/video/69", name: "自然结束的单讲" } } }
  });
  await site.step();
  assert.deepEqual(site.navigations, [player(3)]);
  assert.deepEqual(site.logs, ["已返回原精品课程目录", "已选定目录中的下一门未完成课程"]);
});
test("completed last page stops; completed prior page keeps target filter", async () => {
  const cards = [{ id: 1, name: "完成", count: 1, completed: true }];
  const last = fixture(cards);
  await last.command("start");
  await last.step();
  assert.equal(last.state().mode, "finished");
  assert.deepEqual(last.navigations, []);
  const first = fixture(cards, { pages: 2 });
  await first.command("start");
  await first.step();
  const url = new URL(first.navigations[0]);
  assert.equal(url.searchParams.get("page"), "2");
  assert.equal(url.searchParams.get("required"), "1");
  assert.equal(url.searchParams.get("lesson_id"), "657");
});
test("pause blocks scheduled course navigation", async () => {
  const site = fixture([{ id: 1, name: "一讲", count: 1 }]);
  await site.command("start");
  await site.command("pause");
  await site.step();
  assert.deepEqual(site.navigations, []);
  assert.equal(site.state().mode, "paused");
});

