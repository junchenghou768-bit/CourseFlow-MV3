"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const checkpointSource = fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/checkpoint.js", "utf8");
const platformSource = fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/platform.js", "utf8");
const selectorsSource = fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/selectors.js", "utf8");

function element(tag, value = "", children = [], properties = {}) {
  return {
    tag, children, ...properties,
    get firstElementChild() { return children[0]; },
    get textContent() { return value + children.map((child) => child.textContent).join(""); },
    matches(selector) {
      if (selector === "button[type='button']") return tag === "button" && this.type === "button";
      if (selector.startsWith(":disabled")) return Boolean(this.disabled);
      return tag === selector;
    },
    contains(candidate) { return this === candidate || children.some((child) => child.contains(candidate)); }
  };
}

function dialog({ title = "提示", message = "视频已暂停，点击按钮后继续学习！", extra = [] } = {}) {
  const button = element("button", "继续", [], {
    type: "button", count: 0, click() { this.count += 1; }
  });
  const panel = element("div", "", [
    element("div", title), element("div", message), element("div", "", [button, ...extra])
  ]);
  return { overlay: element("div", "", [panel]), button };
}

function loadHandler(context = {}) {
  return vm.runInNewContext(checkpointSource + "\nLongVideoCheckpointHandler", context);
}
test("checkpoint recognition verifies exact structure and keeps other prompts out", () => {
  const Handler = loadHandler();
  const text = (node) => node.textContent;
  const { overlay, button } = dialog();
  assert.equal(Handler.recognize(overlay, text).button, button);
  assert.equal(Handler.recognize(dialog({ message: "当前视频播放完毕！" }).overlay, text), null);
  assert.equal(Handler.recognize(dialog({ message: "输入验证码后继续学习！" }).overlay, text), null);
  assert.equal(Handler.recognize(dialog({ extra: [element("input")] }).overlay, text), null);
  assert.equal(Handler.recognize(dialog({ title: "身份确认" }).overlay, text), null);
});

test("each real DOM element is clicked at most once", () => {
  const Handler = loadHandler();
  const handler = new Handler();
  const first = dialog().button;
  const next = dialog().button;
  assert.equal(handler.click(first), true);
  assert.equal(handler.click(first), false);
  assert.equal(handler.click(next), true);
  assert.equal(first.count, 1);
  assert.equal(next.count, 1);
});

test("same-origin embedded video and click across a frame respect top-layer hit testing", () => {
  const video = { tag: "video" };
  const button = dialog().button;
  const top = {
    querySelector: () => null,
    querySelectorAll: (selector) => selector.startsWith(".player-box iframe") ? [frame] : [],
    elementFromPoint: () => frame,
    defaultView: { getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }) }
  };
  const inside = {
    defaultView: { ...top.defaultView, get frameElement() { return frame; } },
    querySelectorAll: (selector) => selector === "video" ? [video] : [],
    elementFromPoint: () => button
  };
  const bounds = { left: 0, top: 0, width: 200, height: 140 };
  const frame = element("iframe", "", [], {
    ownerDocument: top, isConnected: true, contentDocument: inside,
    clientLeft: 0, clientTop: 0, offsetWidth: 200, offsetHeight: 140,
    getBoundingClientRect: () => bounds, getClientRects: () => [bounds]
  });
  Object.assign(button, {
    ownerDocument: inside, isConnected: true,
    getBoundingClientRect: () => bounds, getClientRects: () => [bounds]
  });
  const context = vm.createContext({
    URL, location: { href: "https://jjfz.buct.edu.cn/jjfz/play?v_id=1&r=video&stg=1" }, document: top
  });
  vm.runInContext(checkpointSource, context);
  vm.runInContext(fs.readFileSync("outputs/BUCT-Course-Player/core/interaction.js", "utf8"), context);
  vm.runInContext(selectorsSource, context);
  vm.runInContext(platformSource, context);
  const platform = context.buctPlatform;
  assert.equal(platform.media(), video);
  assert.equal(platform.checkpointReady(button), true);
  top.elementFromPoint = () => null;
  assert.equal(platform.checkpointReady(button), false);
  frame.contentDocument = null;
  assert.equal(platform.inaccessiblePlayerFrame(), true);
  assert.equal(platform.media(), null);
});

