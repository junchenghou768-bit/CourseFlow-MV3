"use strict";

// 示例保留域名。复制后用实际验收过的来源、页面路径与参数校验替换。
(() => {
  const origin = "https://courses.example.org";

  function readRoute(address) {
    try {
      const url = new URL(address);
      if (url.origin !== origin || url.pathname !== "/lesson" || url.username || url.password) return null;
      const ids = url.searchParams.getAll("lesson");
      if (ids.length !== 1 || !/^\d+$/.test(ids[0])) return null;
      return { type: "player", id: ids[0], url: url.href };
    } catch {
      return null;
    }
  }

  globalThis.exampleCourseWorker = Object.freeze({
    id: "example-course",
    origin,
    title: "示例课程",
    readRoute,
    supportsMute: (route) => route?.type === "player",
    supportsBreakSkip: () => false,
    resetSkips: () => false,
    getDraft: () => undefined,
    clearDraft: () => false,
    navigation: Object.freeze({
      // 当前示例仅在同一课程页面换文档时接续。
      ownsScope: (state, route) => state.lessonUrl === route.url,
      scopeForUpdate: (_, route) => ({ lessonUrl: route.url }),
      completedCourse: () => null,
      pageKey: () => null,
      createDraft: () => undefined
    })
  });
})();
