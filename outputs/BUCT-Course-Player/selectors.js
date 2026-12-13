"use strict";

globalThis.buctDom = (() => {
  function text(element) {
    return (element?.textContent ?? "").replace(/\s+/g, " ").trim();
  }

  // A matching tier owns the result. An ambiguous tier must not select an action.
  function findOne(root, { primary, alternate = [], byText }) {
    if (!root) return null;
    for (const selector of [primary, ...alternate]) {
      const matches = root.querySelectorAll(selector);
      if (matches.length) return matches.length === 1 ? matches[0] : null;
    }
    if (!byText) return null;
    const matches = [...root.querySelectorAll(byText.within)].filter((node) => text(node) === byText.equals);
    return matches.length === 1 ? matches[0] : null;
  }

  const labels = Object.freeze({
    courseCenter: "课程中心",
    catalog: "精品课程",
    startLearning: "开始学习",
    required: "必修",
    completed: "完成",
    finishTitle: "信息",
    finishMessage: /^当前视频播放完毕[！!]$/,
    confirm: "确定",
    resumeMessage: /^继续观看\s*该视频已播放至\s*[\d:]+\s*从头播放\s*继续播放$/,
    restart: "从头播放",
    resume: "继续播放",
    noticePrefix: "北化课程连续播放助手 · "
  });

  const center = Object.freeze({
    root: ".lesson_center_ul",
    list: ".lesson_center_ul > ul.lesson_c_ul",
    cards: ":scope > li",
    cover: ":scope > a[href]",
    start: Object.freeze({
      primary: ":scope > .lesson_center_a > a.study[url]",
      alternate: Object.freeze([":scope > .lesson_center_a > a.study[href]"]),
      byText: Object.freeze({ within: ":scope > .lesson_center_a > a:is([url], [href])", equals: labels.startLearning })
    }),
    title: ".lesson_ul_title > p",
    number: ".lesson_ul_title > h2",
    counts: ":scope > .lesson_center_dl > dd",
    requiredCount: /^必读课件\s*[：:]\s*(\d+)$/,
    completedCount: /^已完成必读课件\s*[：:]\s*(\d+)$/,
    heading: ".lesson_center > h1"
  });

  const catalog = Object.freeze({
    root: ".q_lesson1_cont",
    heading: ".lesson1_title h2",
    selectedFilter: ".lesson1_right a.lesson1_a_cut",
    requiredFilter: Object.freeze({
      primary: '.lesson1_right a[href*="required=1"]',
      byText: Object.freeze({ within: ".lesson1_right a[href]", equals: labels.required })
    }),
    pagination: ".lesson1_lists > .pages",
    pageCount: /共\s*(\d+)\s*页[，,]\s*(\d+)\s*条记录/,
    cards: ".lesson1_lists > ul > li",
    link: ":scope > .l_list_right > h2 > a[href]",
    cover: ":scope > a.lesson1_img[href]",
    completionMark: ":scope > .lesson_pass",
    metadata: ".l_list_right > .l_list_num",
    lectureCount: /^共\s*(\d+)\s*讲/,
    episodes: "dl > dd > a[href]",
    completedEpisodeClass: "dd_cut_on",
    requiredMark: ".l_list_right > .l_list_num .r_read"
  });

  const player = Object.freeze({
    scope: "#player ",
    frames: ".player-box iframe, #player iframe",
    topVideo: "#player video",
    frameVideo: "video",
    rows: ".vlist > a > .vitem",
    activeClass: "active",
    completionMark: ":scope > .chapter-icon.chapter-icon-green",
    unknownMark: ":scope > .chapter-icon:not(.chapter-icon-green)",
    episodeName: ".info > .vt",
    total: "#listCnt",
    episodeCount: /^共\s*(\d+)\s*集$/,
    title: "#hdTitle",
    currentEpisode: "#curTitle",
    dialogs: ".layui-layer, dialog[open], [role='dialog'], [role='alertdialog'], [aria-modal='true']",
    finishDialog: ".layui-layer.layui-layer-dialog[type='dialog']",
    dialogTitle: ":scope > .layui-layer-title",
    dialogContent: ":scope > .layui-layer-content",
    dialogActions: ":scope > .layui-layer-btn",
    finishButton: "a.layui-layer-btn0",
    finishExcluded: "input, form, iframe, video, canvas, [contenteditable]",
    overlayExcluded: ".layui-layer, .layui-layer-shade",
    overlayRoots: "body > div",
    resumeButtons: "button",
    resumeButton: "button[type='button']",
    resumeExcluded: "input, select, textarea, iframe, form, [contenteditable]",
    rateOptions: "ul.xg-options-list.xgplayer-playbackrate > li.option-item[rate]",
    playOverlay: "xg-start.xgplayer-start",
    playBar: "xg-icon.xgplayer-play",
    disabled: ":disabled, [aria-disabled='true']",
    returnLink: ".hd-actions > a[href]",
    shell: ".player-shell",
    notice: "p[role='alert']",
    watchedContext: ".vlist, #listCnt, #hdTitle, #curTitle",
    watchedControls: "#player video, #player xg-start.xgplayer-start, #player xg-icon.xgplayer-play",
    watchedNodes: "video, iframe, #player, .vlist, xg-start, xg-icon.xgplayer-play",
    watchedDescendants: "video, iframe, #player, .vlist"
  });

  function availableLink(link) {
    return Boolean(link && !link.closest?.("[disabled], [aria-disabled='true'], [inert], [hidden], .disabled"));
  }

  return Object.freeze({ text, findOne, availableLink, labels, center, catalog, player });
})();
