"use strict";

globalThis.courseFlowAlerts = (() => {
  const messages = Object.freeze({
    blocked: "课程任务已暂停。打开扩展查看原因。",
    finished: "当前自动学习范围已完成。",
    videoFinished: "当前 HTML5 视频已自然播完。",
    hidden: "建议将课程页拖出为独立窗口保持前台。"
  });

  function endpoint(value) {
    if (typeof value !== "string" || value.length > 2048 || !/^https:\/\//i.test(value.trim())) return null;
    try {
      const url = new URL(value.trim());
      if (url.protocol !== "https:" || url.hostname.includes("*") || url.username || url.password || url.hash) return null;
      return { url: url.href, permission: `https://${url.hostname}/*` };
    } catch {
      return null;
    }
  }

  function desktop(kind, id, title = "CourseFlow-MV3") {
    return chrome.notifications.create(id, {
      type: "basic", title, message: messages[kind],
      iconUrl: chrome.runtime.getURL("assets/notification.png"), silent: true
    });
  }

  async function postWebhook(target, kind) {
    const controller = new AbortController();
    let expired = false;
    const timer = setTimeout(() => { expired = true; controller.abort(); }, 5000);
    try {
      const response = await fetch(target.url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal: controller.signal,
        body: JSON.stringify({ event: kind, message: messages[kind], time: new Date().toISOString() })
      });
      void response.body?.cancel().catch(() => {});
      return response.ok ? null : "Webhook 接收失败。";
    } catch {
      return expired ? "Webhook 发送超时。" : "Webhook 发送失败。";
    } finally {
      clearTimeout(timer);
    }
  }

  return Object.freeze({ endpoint, desktop, postWebhook });
})();
