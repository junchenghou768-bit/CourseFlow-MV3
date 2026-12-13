"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const test = require("node:test");
const SRC = fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/platform.js", "utf8");
const SELECTORS = fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/selectors.js", "utf8");
const BASE = "https://jjfz.buct.edu.cn/jjfz/play?v_id=9&r=video&pg=1&stg=69";
function fixture(params, { active = [11], title = "本地测试 上", missingRow = false, duplicate = false } = {}) {
  const rows = [11, duplicate ? 11 : 12, 13].map((id, index) => ({
    parentElement: { href: BASE + "&r_id=" + id, target: "" },
    classList: { contains: (value) => value === "active" && active.includes(id) },
    querySelector(query) {
      if (query === ".info > .vt") return { textContent: ["本地测试 上", "本地测试 中", "本地测试 下"][index] };
      return null;
    }
  }));
  if (missingRow) rows.pop();
  const context = vm.createContext({
    URL, location: { href: BASE + params },
    document: {
      querySelectorAll: () => rows,
      querySelector: (selector) => ({ textContent: selector === "#curTitle" ? title : "共 3 集" })
    }
  });
  vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/core/interaction.js", "utf8"), context);
  vm.runInContext(SELECTORS, context);
  vm.runInContext(SRC, context);
  return context.buctPlatform.playlist();
}
test("course entry without r_id uses exactly one active row and equal video title", () => {
  const list = fixture("&t=2");
  assert.equal(list.ready, true);
  assert.equal(list.current.id, "11");
  assert.equal(fixture("", { title: "不同标题" }).ready, false);
  assert.equal(fixture("", { active: [] }).ready, false);
  assert.equal(fixture("", { active: [11, 12] }).ready, false);
  assert.equal(fixture("", { duplicate: true }).ready, false);
  assert.equal(fixture("", { missingRow: true }).ready, false);
});
test("explicit episode IDs must match the highlighted row", () => {
  assert.equal(fixture("&r_id=11").ready, true);
  assert.equal(fixture("&r_id=12").ready, false);
  assert.equal(fixture("&r_id=").ready, false);
  assert.equal(fixture("&r_id=11&r_id=11").ready, false);
});

