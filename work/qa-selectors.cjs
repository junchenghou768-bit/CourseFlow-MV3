"use strict";

const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const context = vm.createContext({});
vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/core/interaction.js", "utf8"), context);
vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/selectors.js", "utf8"), context);
const { findOne, text, center, catalog, player, labels } = context.buctDom;

const node = (textContent) => ({ textContent });
const root = (nodes) => ({ querySelectorAll: (selector) => nodes[selector] ?? [] });

test("the primary selector wins over alternate CSS and text candidates", () => {
  const primary = node("开始学习");
  const match = findOne(root({
    ":scope > .lesson_center_a > a.study[url]": [primary],
    ":scope > .lesson_center_a > a.study[href]": [node("开始学习")],
    ":scope > .lesson_center_a > a:is([url], [href])": [node("开始学习")]
  }), center.start);
  assert.equal(match, primary);
});

test("the alternate CSS tier wins when the primary is absent", () => {
  const alternate = node("开始学习");
  assert.equal(findOne(root({
    ":scope > .lesson_center_a > a.study[href]": [alternate],
    ":scope > .lesson_center_a > a:is([url], [href])": [node("开始学习")]
  }), center.start), alternate);
});

test("the text fallback is exact and only searches the configured controls", () => {
  const required = node("\n 必修\t ");
  assert.equal(text(required), "必修");
  assert.equal(findOne(root({
    ".lesson1_right a[href]": [node("必修资料"), required],
    "a[href]": [node("必修"), node("必修")]
  }), catalog.requiredFilter), required);
  assert.equal(findOne(root({ "a[href]": [required] }), catalog.requiredFilter), null);
  assert.equal(findOne(null, center.start), null);
});

test("ambiguous candidates stop selection at every tier", () => {
  const duplicates = [node("开始学习"), node("开始学习")];
  assert.equal(findOne(root({
    ":scope > .lesson_center_a > a.study[url]": duplicates,
    ":scope > .lesson_center_a > a.study[href]": [node("开始学习")]
  }), center.start), null);
  assert.equal(findOne(root({
    ":scope > .lesson_center_a > a.study[href]": duplicates,
    ":scope > .lesson_center_a > a:is([url], [href])": [node("开始学习")]
  }), center.start), null);
  assert.equal(findOne(root({ ":scope > .lesson_center_a > a:is([url], [href])": duplicates }), center.start), null);
});

test("completion and dialog recognition retain their exact structural and wording requirements", () => {
  assert.equal(player.completionMark, ":scope > .chapter-icon.chapter-icon-green");
  assert.equal(player.finishButton, "a.layui-layer-btn0");
  assert.ok(labels.finishMessage.test("当前视频播放完毕！"));
  assert.ok(!labels.finishMessage.test("当前视频播放完毕！请确认身份"));
  assert.ok(!labels.resumeMessage.test("继续观看 请输入验证码 从头播放 继续播放"));
});
