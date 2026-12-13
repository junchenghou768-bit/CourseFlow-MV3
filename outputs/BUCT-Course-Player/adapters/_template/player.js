"use strict";

// 请从真实页面验证这些选择器，使用课程区域内可以唯一定位的原生控件。
globalThis.exampleCoursePlayer = (() => {
  const selectors = Object.freeze({
    video: "main video",
    dialog: "dialog[open], [role='dialog'], [aria-modal='true']"
  });

  function inspect(document) {
    // 此模板还没有核验过任何普通弹窗。遇到提示全部交给本人处理。
    if ([...document.querySelectorAll(selectors.dialog)].some((item) => item.getClientRects().length)) {
      return { kind: "blocked", reason: "请本人处理页面提示。" };
    }
    const videos = [...document.querySelectorAll(selectors.video)]
      .filter((video) => video.isConnected && video.getClientRects().length);
    if (videos.length !== 1) return { kind: "blocked", reason: "无法唯一确认视频。" };
    return { kind: "video", video: videos[0] };
  }

  // 页面入口应先接入 Worker，再复用通用媒体核验。
  // 已经确认结束的媒体也须由站点适配器另行核验平台完成标记。
  return Object.freeze({ inspect });
})();
