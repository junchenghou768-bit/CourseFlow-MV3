"use strict";

globalThis.buctRoutes = (() => {
  const origin = "https://jjfz.buct.edu.cn";

  function param(url, name) {
    const values = url.searchParams.getAll(name);
    return values.every((value) => value === values[0]) ? values[0] ?? "" : null;
  }

  function directoryUrl(directory, page = directory.page) {
    const url = new URL("/jjfz/lesson/video", origin);
    url.searchParams.set("lesson_id", directory.lesson);
    if (directory.required) url.searchParams.set("required", directory.required);
    if (page > 1) url.searchParams.set("page", String(page));
    url.searchParams.set("stg", directory.stage);
    return url.href;
  }

  function read(address, base) {
    let url;
    try { url = new URL(address, base); } catch { return null; }
    if (url.origin !== origin || url.username || url.password) return null;
    const stage = param(url, "stg");
    if (!/^\d+$/.test(stage ?? "")) return null;
    if (["/jjfz/lesson", "/jjfz/lesson/"].includes(url.pathname) &&
        [...url.searchParams.keys()].every((name) => name === "stg")) {
      return { type: "center", stage, url: new URL("/jjfz/lesson?stg=" + stage, origin).href };
    }
    if (url.pathname === "/jjfz/play") {
      const video = param(url, "v_id");
      const kind = param(url, "r");
      if (!/^\d+$/.test(video ?? "") || !kind) return null;
      return { type: "player", course: [video, kind, stage].join("/"), kind, stage, url: url.href };
    }
    if (url.pathname !== "/jjfz/lesson/video" ||
        [...url.searchParams.keys()].some((name) => !["lesson_id", "stg", "required", "page", "_"].includes(name))) {
      return null;
    }
    const lesson = param(url, "lesson_id");
    const required = param(url, "required");
    const page = Number(param(url, "page") || 1);
    if (!/^\d+$/.test(lesson ?? "") || !["", "1", "0"].includes(required) ||
        param(url, "page") === null || !Number.isSafeInteger(page) || page < 1) return null;
    const filter = required === "1" ? required : "";
    const directory = { type: "catalog", lesson, stage, required: filter, page, key: [lesson, stage, filter].join("/") };
    return { ...directory, url: directoryUrl(directory) };
  }

  return { origin, read, directoryUrl };
})();
