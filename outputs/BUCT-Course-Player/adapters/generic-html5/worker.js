"use strict";

globalThis.genericHtml5Worker = Object.freeze({
  id: "generic-html5",
  title: "CourseFlow · 通用 HTML5",
  finishedAlert: "videoFinished",
  unsupportedRoute: "这个页面没有启用通用模式。",
  supportsMute: (route) => Boolean(route),
  supportsBreakSkip: () => false,
  resetSkips: () => false,
  getDraft: () => undefined,
  clearDraft: () => false,
  navigation: Object.freeze({
    ownsScope: (state, route) => state.mediaPage === route.href,
    scopeForUpdate: (_, route) => ({ mediaPage: route.href, siteOrigin: route.origin }),
    completedCourse: () => null,
    pageKey: () => null,
    createDraft: () => undefined
  })
});
