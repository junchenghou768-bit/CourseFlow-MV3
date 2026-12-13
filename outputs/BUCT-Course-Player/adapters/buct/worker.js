"use strict";

globalThis.buctWorker = Object.freeze({
  id: "buct",
  acceptsLegacySessions: true,
  origin: globalThis.buctRoutes.origin,
  title: "CourseFlow-MV3 · 北化",
  storage: Object.freeze({
    session: "buctSession",
    journal: "buctJournal",
    draft: "buctV8CenterDraft",
    mute: "buctMutedAutoplayRetry",
    rest: "buctCourseRest",
    webhook: "buctWebhookUrl"
  }),
  healthAlarm: "buct-tab-health",
  discardDraftMessage: "discardCenterDraft",
  unsupportedRoute: "此页面不是已适配的北化学习页面。",
  openLearningPage: "请先打开北化培训平台的课程中心、精品课程目录或播放页。",
  readRoute: globalThis.buctRoutes.read,
  navigation: globalThis.buctNavigation,
  supportsMute: (route) => route?.type === "player",
  supportsBreakSkip: (route) => route.type !== "player",
  getDraft: (draft, route) => route.type === "center" && draft?.stage === route.stage ? draft : undefined,
  resetSkips: (message, route) => route.type === "center" && message.state.phase?.resetReview,
  clearDraft: (state, type) => state.center && (["stopped", "finished"].includes(state.mode) || type === "start")
});
