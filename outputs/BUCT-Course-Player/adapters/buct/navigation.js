"use strict";

globalThis.buctNavigation = (() => {
  function pageKey(route) {
    if (route?.type === "center") return "center:" + route.stage;
    if (route?.type === "catalog") return "catalog:" + route.key + ":" + route.page;
    return null;
  }

  function catalogHasSkips(state) {
    const key = state?.catalog?.key;
    return Boolean(key && Object.entries(state.skippedPages ?? {}).some(([page, count]) =>
      count > 0 && page.startsWith("catalog:" + key + ":")));
  }

  function ownsScope(current, route) {
    if (route.type === "center") return current.center?.stage === route.stage;
    if (route.type === "catalog") {
      if (current.phase?.kind === "centerFilter" && !route.required && route.page === 1 &&
          route.lesson === current.catalog?.lesson && route.stage === current.catalog?.stage) return true;
      return current.catalog?.key === route.key && (current.catalog.page === route.page ||
        (current.phase?.kind === "catalogPage" && current.catalog.page === route.page + 1));
    }
    return current.course === route.course;
  }

  function scopeForUpdate(current, route, message) {
    let catalog = current?.catalog ?? null;
    let course = current?.course ?? null;
    let center = current?.center ?? null;
    if (message.type === "start") {
      if (route.type === "center") return { center: { stage: route.stage, url: route.url, target: null }, catalog: null, course: null };
      return route.type === "catalog"
        ? { center: null, catalog: { ...route, done: [], target: null }, course: null }
        : { center: null, catalog: null, course: route.course };
    }
    if (message.state.mode !== "running") return { center, catalog, course };
    const phase = message.state.phase;
    if (route.type === "center" && phase?.kind === "centerReady") {
      let deferred = phase.resetReview ? [] : center?.deferred ?? [];
      if (phase.deferLesson && phase.deferLesson === center?.target?.lesson && catalogHasSkips(current)) {
        deferred = [...new Set([...deferred, phase.deferLesson])];
      }
      return { center: { ...center, deferred, target: null }, catalog: null, course: null };
    }
    if (route.type === "center" && phase?.kind === "centerOpen") {
      const target = buctRoutes.read(phase.href);
      if (target?.type !== "catalog" || target.stage !== route.stage || target.page !== 1 || target.required ||
          !Number.isSafeInteger(phase.required) || phase.required < 1 || typeof phase.name !== "string") {
        throw new Error("开始学习入口或必读课件数量无效。");
      }
      center = { ...center, target: { lesson: target.lesson, required: phase.required, name: phase.name } };
      return { center, catalog: { ...target, done: [], target: null }, course: null };
    }
    if (route.type === "catalog" && phase?.kind === "centerFilter") {
      const target = buctRoutes.read(phase.href);
      if (!center || center.target?.lesson !== route.lesson || route.required || target?.type !== "catalog" ||
          target.lesson !== route.lesson || target.stage !== route.stage || target.required !== "1" || target.page !== 1) {
        throw new Error("必修筛选链接与当前课程不符。");
      }
      return { center, catalog: { ...catalog, ...target }, course: null };
    }
    if (route.type === "catalog" && phase?.kind === "centerReturn") {
      if (center?.target?.lesson !== route.lesson || route.required !== "1") throw new Error("必修课程与课程中心任务不符。");
      course = null;
    }
    if (!catalog) return { center, catalog, course };
    if (route.type === "catalog" && phase?.kind === "catalogOpen") {
      const target = buctRoutes.read(phase.href);
      if (target?.type !== "player" || target.kind !== "video" || target.stage !== route.stage ||
          !Number.isSafeInteger(phase.lectures) || phase.lectures < 1 || typeof phase.name !== "string") {
        throw new Error("课程链接与当前目录不一致。");
      }
      catalog = { ...catalog, target: { course: target.course, name: phase.name, lectures: phase.lectures } };
      course = target.course;
    } else if (route.type === "catalog" && phase?.kind === "catalogPage") {
      const target = buctRoutes.read(phase.href);
      if (target?.type !== "catalog" || target.key !== route.key || target.page !== route.page + 1) {
        throw new Error("分页链接超出了当前目录。");
      }
      catalog = { ...catalog, page: target.page, url: target.url, target: null };
      course = null;
    } else if (route.type === "player" && phase?.kind === "catalogReturn") {
      if (catalog.target?.course !== route.course) throw new Error("已结束的课程不属于当前目录任务。");
      if (!catalog.done.includes(course)) catalog = { ...catalog, done: [...catalog.done, course] };
    } else if (route.type === "catalog" && phase?.kind === "catalogReady") {
      catalog = { ...catalog, page: route.page, url: route.url, target: null };
      course = null;
    }
    return { center, catalog, course };
  }

  function completedCourse(current, state, route) {
    const phase = state.phase;
    const previous = current?.phase?.kind;
    const verifiedCenter = route.type === "center" && ["centerReturn", "centerVerify"].includes(previous) &&
      phase?.kind === "centerReady" && phase.verified === true && current.center?.target;
    const verifiedCatalog = route.type === "catalog" && !current?.center && previous === "catalogReturn" &&
      phase?.kind === "catalogReady" && current.catalog?.done.includes(current.catalog?.target?.course);
    return verifiedCenter || verifiedCatalog ? phase.hasNext === true : null;
  }

  function createDraft(current) {
    if (current?.center && ["running", "paused", "blocked"].includes(current.mode)) {
      return { version: 1, stage: current.center.stage,
        name: current.center.target?.name, lesson: current.center.target?.lesson, material: current.catalog?.target?.course,
        phase: current.phase?.kind, savedAt: new Date().toISOString() };
    }
  }

  return Object.freeze({ pageKey, catalogHasSkips, ownsScope, scopeForUpdate, completedCourse, createDraft });
})();
