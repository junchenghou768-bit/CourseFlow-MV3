"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const root = "outputs/BUCT-Course-Player/";
const scripts = [
  "core/interaction.js", "core/diagnostics.js", "adapters/buct/selectors.js", "adapters/buct/routes.js",
  "adapters/buct/navigation.js", "core/task-state.js", "adapters/buct/diagnostics.js", "adapters/buct/catalog.js"
].map((file) => fs.readFileSync(root + file, "utf8"));
const origin = "https://jjfz.buct.edu.cn";
const directory = origin + "/jjfz/lesson/video?lesson_id=657&required=1&stg=69";
const allDirectory = directory.replace("&required=1", "");
const center = { stage: "69", url: origin + "/jjfz/lesson?stg=69",
  target: { lesson: "657", name: "第二课", required: 2 } };
const player = (id, episode) => origin + "/jjfz/play?v_id=" + id + "&r=video&stg=69" + (episode ? "&r_id=" + episode : "");
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function fixture(cards, { initial = null, pages = 1, address = directory, requiredLinks } = {}) {
  let state = initial;
  let receive;
  const navigations = [];
  const logs = [];
  const snapshots = [];
  const jobs = [];
  const nodes = cards.map((card) => ({
    querySelector(selector) {
      switch (selector) {
        case ":scope > .l_list_right > h2 > a[href]": return { href: card.href ?? player(card.id), textContent: card.name };
        case ":scope > a.lesson1_img[href]": return {
          href: player(card.id),
          querySelector: () => card.completed ? { textContent: "完成" } : null
        };
        case ".l_list_right > .l_list_num": return { textContent: "共" + card.count + "讲 必修" };
        case ".l_list_right > .l_list_num .r_read": return card.required === false ? null : { textContent: " 必 修 " };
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
        case ".lesson1_right a.lesson1_a_cut": return { href: address };
        case ".lesson1_lists > .pages": return { textContent: "共" + pages + "页，" + (cards.length * pages) + "条记录" };
        default: return null;
      }
    },
    querySelectorAll(selector) {
      switch (selector) {
        case ".lesson1_lists > ul > li": return nodes;
        case '.lesson1_right a[href*="required=1"]': return requiredLinks ?? [];
        case ".lesson1_right a[href]": return [{ href: allDirectory, textContent: "全部" },
          { href: directory, textContent: "必修" }];
        default: return [];
      }
    }
  };
  const context = vm.createContext({
    URL,
    location: { href: address, pathname: "/jjfz/lesson/video", assign: (url) => navigations.push(url) },
    document: { querySelector: () => catalog, hidden: false, addEventListener() {} },
    window: { addEventListener() {} },
    MutationObserver: class { observe() {} },
    setTimeout(fn) { jobs.push(fn); return fn; },
    clearTimeout(fn) { const index = jobs.indexOf(fn); if (index >= 0) jobs.splice(index, 1); },
    chrome: {
      runtime: {
        id: "test",
        onMessage: { addListener(fn) { receive = fn; } },
        async sendMessage(request) {
          if (request.type === "attach") return { state };
          if (request.type === "skipRest") {
            state = { ...state, restUntil: null, revision: state.revision + 1 };
            return { state };
          }
          if (request.type === "skipped") {
            const key = "catalog:657/69/1:" + (new URL(address).searchParams.get("page") ?? 1);
            state = { ...state, skippedPages: { ...state.skippedPages, [key]: request.count } };
            return { state };
          }
          if (request.entry) logs.push(request.entry.event);
          if (request.entry?.snapshot) snapshots.push(request.entry.snapshot);
          state = {
            ...request.state,
            revision: (state?.revision ?? 0) + 1,
            center: state?.center ?? null,
            skippedPages: state?.skippedPages,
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
    inspect: () => new Promise((resolve) => receive({ type: "inspect" }, { id: "test" }, resolve)),
    async step() { await flush(); jobs.shift()?.(); await flush(); },
    navigations, logs, snapshots, state: () => state
  };
}

test("directory startup skips completed cards and opens next single course in order", async () => {
  const site = fixture([{ id: 1, name: "已完成", count: 1, completed: true }, { id: 2, name: "单讲", count: 1 }]);
  assert.equal((await site.command("start")).status.ready, true);
  await site.step();
  assert.deepEqual(site.navigations, [player(2)]);
  assert.equal(site.state().phase.lectures, 1);
});

test("a catalog rest keeps the next card closed until a skip clears the scheduled timer", async () => {
  const restUntil = Date.now() + 60_000;
  const site = fixture([{ id: 1, name: "已完成", count: 1, completed: true }, { id: 2, name: "待学习", count: 1 }],
    { initial: { mode: "running", phase: { kind: "catalogReady" }, revision: 4, restUntil,
      catalog: { page: 1, done: [], target: null } } });
  await site.step();
  assert.equal((await site.inspect()).status.restUntil, restUntil);
  assert.deepEqual(site.navigations, []);
  assert.equal((await site.command("skipRest")).status.restUntil, null);
  await site.step();
  assert.deepEqual(site.navigations, [player(2)]);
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

test("center runs follow the real required selector and block count mismatches", async () => {
  const cards = [{ id: 1, name: "课件一", count: 1 }];
  const state = { mode: "running", phase: { kind: "centerOpen" }, revision: 2,
    center, catalog: { page: 1, done: [], target: null } };
  const unfiltered = fixture(cards, { address: allDirectory, initial: state });
  await unfiltered.step();
  assert.deepEqual(unfiltered.navigations, [directory]);
  assert.equal(unfiltered.state().phase.kind, "centerFilter");
  const mismatch = fixture(cards, { initial: { ...state, phase: { kind: "centerFilter" } } });
  await mismatch.step();
  assert.equal(mismatch.state().mode, "blocked");
  assert.match(mismatch.state().error, /数量或标签不一致/);
  assert.deepEqual(mismatch.navigations, []);
});

test("first finished material does not finish the course; last material returns to center", async () => {
  const cards = [{ id: 1, name: "已完成课件", count: 1 }, { id: 2, name: "下一课件", count: 2 }];
  const state = { mode: "running", phase: { kind: "catalogReturn" }, revision: 4,
    center, catalog: { page: 1, done: ["1/video/69"], target: { course: "1/video/69", name: cards[0].name } } };
  const more = fixture(cards, { initial: state });
  await more.step();
  assert.deepEqual(more.navigations, [player(2)]);
  const all = fixture(cards, { initial: { ...state, catalog: { page: 1, done: ["1/video/69", "2/video/69"],
    target: { course: "2/video/69", name: cards[1].name } } } });
  await all.step();
  assert.deepEqual(all.navigations, [center.url]);
  assert.equal(all.state().phase.kind, "centerReturn");
});

test("a fresh directory retries a previously chosen matching material at most once", async () => {
  const cards = [{ id: 1, name: "课件", count: 1 }];
  const state = { mode: "running", phase: { kind: "catalogOpen" }, revision: 3,
    catalog: { page: 1, done: [], target: { course: "1/video/69", name: "课件", lectures: 1 } } };
  const first = fixture(cards, { initial: state });
  await first.step();
  assert.deepEqual(first.navigations, [player(1)]);
  assert.equal(first.state().phase.retried, true);
  const second = fixture(cards, { initial: { ...state, phase: first.state().phase } });
  await second.step();
  assert.equal(second.state().mode, "blocked");
  assert.deepEqual(second.navigations, []);
});

test("a required filter candidate cannot send the center run to a different lesson", async () => {
  const cards = [{ id: 1, name: "课件一", count: 1 }];
  const initial = { mode: "running", phase: { kind: "centerOpen" }, revision: 2,
    center, catalog: { page: 1, done: [], target: null } };
  const valid = fixture(cards, { address: allDirectory, initial,
    requiredLinks: [{ href: directory, textContent: "必修" }] });
  await valid.step();
  assert.deepEqual(valid.navigations, [directory]);
  const wrong = fixture(cards, { address: allDirectory, initial,
    requiredLinks: [{ href: directory.replace("lesson_id=657", "lesson_id=658"), textContent: "必修" }] });
  await wrong.step();
  assert.equal(wrong.state().mode, "blocked");
  assert.deepEqual(wrong.navigations, []);
});

test("a non-video card is counted and does not prevent the next valid video from opening", async () => {
  const invalid = { id: 3, name: "课程文档", count: 1, href: origin + "/jjfz/lesson/handout?lesson_id=657&stg=69" };
  const playable = { id: 7, name: "视频课件", count: 1 };
  const site = fixture([invalid, playable]);
  await site.command("start");
  await site.step();
  assert.deepEqual(site.navigations, [player(7)]);
  assert.equal((await site.inspect()).status.skipped, 1);
  const end = fixture([invalid, { ...playable, completed: true }], { initial: { ...site.state(), phase: { kind: "catalogReady" } } });
  await end.step();
  assert.equal(end.state().mode, "blocked");
  assert.equal(end.snapshots.at(-1).pathname, "/jjfz/lesson/video");
  assert.equal(end.snapshots.at(-1).dom.catalog, true);
  assert.match(end.state().error, /1 项已跳过/);
  assert.deepEqual(end.navigations, []);
});

test("skipped items survive pagination and same-page rescans do not double-count them", async () => {
  const page = fixture([{ id: 4, name: "不可用课件" }], { pages: 2 });
  await page.command("start");
  await page.step();
  const second = fixture([{ id: 8, name: "完成课件", count: 1, completed: true }], { pages: 2,
    initial: { ...page.state(), catalog: { ...page.state().catalog, page: 2 } }, address: page.navigations[0] });
  await second.step();
  assert.equal(second.state().mode, "blocked");
  assert.equal((await second.inspect()).status.skipped, 1);
  assert.equal((await second.inspect()).status.skipped, 1);
});

test("a center run returns and marks unverified materials without calling them complete", async () => {
  const state = { mode: "running", phase: { kind: "centerFilter" }, revision: 3,
    center, catalog: { ...center.target, key: "657/69/1", done: [], page: 1 } };
  const site = fixture([{ id: 2, name: "未开放" }, { id: 1, name: "已完成", count: 1, completed: true }], { initial: state });
  await site.step();
  assert.deepEqual(site.navigations, [center.url]);
  assert.ok(site.logs.includes("本门课件有跳过项，返回课程中心"));
  assert.equal((await site.inspect()).status.skipped, 1);
});

