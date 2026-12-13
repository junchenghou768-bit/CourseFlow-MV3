"use strict";

globalThis.LongVideoCheckpointHandler = class LongVideoCheckpointHandler {
  #seen = new WeakSet();
  #attempted = new WeakSet();

  static recognize(overlay, text) {
    if (overlay.children.length !== 1) return null;
    const panel = overlay.firstElementChild;
    if (!panel.matches("div") || panel.children.length !== 3) return null;
    const [title, message, actions] = panel.children;
    if (![title, message, actions].every((element) => element.matches("div")) ||
        title.children.length || message.children.length || actions.children.length !== 1 ||
        text(title) !== "提示" || !/^视频已暂停，点击按钮后继续学习[！!]$/.test(text(message))) return null;
    const button = actions.firstElementChild;
    if (!button.matches("button[type='button']") || button.children.length || text(button) !== "继续") return null;
    return { kind: "checkpoint", button };
  }

  firstSeen(button) {
    if (this.#seen.has(button)) return false;
    this.#seen.add(button);
    return true;
  }

  hasAttempted(button) {
    return this.#attempted.has(button);
  }

  click(button) {
    if (this.hasAttempted(button)) return false;
    this.#attempted.add(button);
    button.click();
    return true;
  }
};
