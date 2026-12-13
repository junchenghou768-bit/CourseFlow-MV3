"use strict";

globalThis.genericHtml5Player = (() => {
  const dialogSelector = "dialog[open], [role='dialog'], [role='alertdialog'], [aria-modal='true']";
  const messages = Object.freeze({
    missing: "没有找到可用的标准 HTML5 视频。请先打开带视频的课程播放页。",
    ambiguous: "检测到多个可见视频，无法确认主播放器。请关闭多余视频后重试。",
    dialog: "网页有提示需要本人处理。请处理后重试。",
    covered: "播放器当前不可操作。请将视频移到视野内，并检查是否被遮挡。",
    changed: "播放器或视频来源已变化。请确认当前视频后重试。",
    ended: "当前视频已经结束。请在网页手动开始播放后重试。"
  });

  function visible(element) {
    if (!element.isConnected || !element.getClientRects().length || element.closest("[hidden], [inert], [aria-hidden='true']")) {
      return false;
    }
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    return Boolean(style && style.display !== "none" && style.visibility === "visible" && Number(style.opacity) !== 0);
  }

  function source(video) {
    if (video.srcObject || video.duration === Infinity) return null;
    const declared = video.querySelectorAll("source[src]");
    return video.currentSrc || video.src || (declared.length === 1 ? declared[0].src : null);
  }

  function inspect(document) {
    if ([...document.querySelectorAll(dialogSelector)].some(visible)) return { reason: "dialog" };
    const visibleVideos = [...document.querySelectorAll("video")].filter(visible);
    const candidates = visibleVideos.map((video) => ({ video, source: source(video) }));
    // A second visible video still counts as ambiguous while its source is being initialized.
    if (candidates.length > 1) return { reason: "ambiguous" };
    return candidates[0]?.source ? candidates[0] : { reason: "missing" };
  }

  return Object.freeze({ inspect, messages });
})();
