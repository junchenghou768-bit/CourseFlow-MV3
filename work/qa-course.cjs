"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { execFileSync } = require("node:child_process");
const content = fs.readFileSync("outputs/BUCT-Course-Player/adapters/buct/content.js", "utf8");
const fixtureUrl = "https://jjfz.buct.edu.cn/jjfz/play?v_id=1&r_id=11&r=video&stg=1";
const setupFixture = function setupFixture(test) {
  const saved = test.saved && { mode: test.saved, phase: null, error: "" };
  let state = saved ?? null;
  let listener;
  let ended = false;
  let paused = true;
  let played = 0;
  let acknowledged = 0;
  let attemptedVerification = 0;
  let switched = 0;
  let stageMismatch = "";
  const getStatus = () => request({ type: "inspect" }).then((answer) => answer.status);
  const request = (message) => new Promise((resolve) => listener(message, { id: "local-fixture" }, resolve));
  const command = (action) => request({ type: "command", action });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  window.chrome = {
    runtime: {
      id: "local-fixture",
      onMessage: { addListener(fn) { listener = fn; } },
      async sendMessage(message) {
        if (message.type === "attach") return { state };
        state = { ...message.state, revision: (state?.revision ?? 0) + 1 };
        return { state };
      }
    }
  };
  const video = document.querySelector("video");
  Object.defineProperties(video, {
    paused: { get: () => paused },
    ended: { get: () => ended },
    duration: { get: () => 60 },
    currentTime: { get: () => (ended ? 60 : played ? 10 : 0) }
  });
  video.pause = () => {
    paused = true;
    video.dispatchEvent(new Event("pause"));
  };
  document.querySelector("xg-start").onclick = () => {
    played += 1;
    paused = false;
    video.dispatchEvent(new Event("playing"));
  };
  function addDialog(message, verification) {
    const dialog = document.createElement("div");
    dialog.className = "layui-layer layui-layer-dialog";
    dialog.setAttribute("type", "dialog");
    dialog.innerHTML = '<div class="layui-layer-title">信息</div><div class="layui-layer-content"></div>' +
      '<div class="layui-layer-btn"><a class="layui-layer-btn0">确定</a></div>';
    dialog.querySelector(".layui-layer-content").textContent = message;
    dialog.querySelector("a").onclick = () => {
      if (verification) {
        attemptedVerification += 1;
        return;
      }
      acknowledged += 1;
      if (state?.phase?.kind !== "ack") stageMismatch = "ack not saved before click";
      dialog.remove();
      setTimeout(() => {
        const mark = document.createElement("div");
        mark.className = "chapter-icon chapter-icon-green";
        document.querySelector(".vitem.active").prepend(mark);
      }, 500);
    };
    document.body.append(dialog);
  }
  document.querySelectorAll(".vlist > a").forEach((link) => {
    link.onclick = (event) => {
      event.preventDefault();
      switched += 1;
      if (state?.phase?.kind !== "switch") stageMismatch = "switch not saved before click";
      if (!document.querySelector(".vitem.active > .chapter-icon-green")) {
        stageMismatch = "switched before green";
      }
    };
  });
  if (test.name === "existing") addDialog("当前视频播放完毕！", false);
  if (test.name === "verification") addDialog("请本人确认学习后输入验证码", true);
  if (test.name === "conflict") {
    addDialog("当前视频播放完毕！", false);
    addDialog("请本人确认学习", true);
  }
  window.localTest = async () => {
    const before = await getStatus();
    if (!test.saved) await command("start");
    if (test.name === "natural") {
      await sleep(1100);
      ended = true;
      paused = true;
      video.dispatchEvent(new Event("ended"));
      await sleep(250);
      if (state?.phase?.kind !== "ending") stageMismatch = "ended did not enter waiting state";
      addDialog("当前视频播放完毕！", false);
    }
    await sleep(1700);
    const after = await getStatus();
    if (test.name === "verification" || test.name === "conflict") {
      if (after.mode !== "blocked") stageMismatch ||= "verification not blocked";
    }
    if (test.name === "existing" && before.dialog !== "finish") stageMismatch ||= "startup recognition failed";
    if (test.saved && after.mode !== test.saved) stageMismatch ||= "persisted mode changed";
    if (test.name === "all" && after.mode !== "finished") stageMismatch ||= "all-green did not finish";
    if (acknowledged !== test.ack || switched !== test.switch || played !== test.play || attemptedVerification) {
      stageMismatch ||= "wrong clicks " + JSON.stringify({ acknowledged, switched, played, attemptedVerification });
    }
    parent.postMessage({ name: test.name, failure: stageMismatch }, "*");
  };
};
const launchDriver = function launchDriver(frames) {
  const results = [];
  const output = document.querySelector("pre");
  window.addEventListener("message", (event) => {
    if (!event.data?.name || typeof event.data.failure !== "string") return;
    results.push(event.data);
    if (results.length === frames.length) output.textContent = "RESULT " + JSON.stringify(results);
  });
  for (const html of frames) {
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:absolute;left:0;top:30px;width:650px;height:480px;";
    frame.srcdoc = html;
    document.body.append(frame);
  }
};
const script = (source) => "<script>" + source.replaceAll("</script", "<\\/script") + "</script>";
const fixture = (test) => {
  const marker = test.name === "all" ? '<div class="chapter-icon chapter-icon-green"></div>' : "";
  const fixtures = [
    { id: 11, active: true, mark: marker },
    { id: 12, active: false, mark: '<div class="chapter-icon chapter-icon-green"></div>' },
    { id: 13, active: false, mark: marker }
  ].map(({ id, mark, active }) => '<a href="' + fixtureUrl.replace("r_id=11", "r_id=" + id) +
    '"><div class="vitem ' + (active ? "active" : "") + '">' + mark + '<div class="info"><div class="vt">' +
    id + '</div></div></div></a>').join("");
  return '<!doctype html><meta charset=utf-8><style>video{width:250px;height:150px}xg-start{display:block;width:60px;height:30px}' +
    '.layui-layer{position:fixed;top:10px;left:390px;width:210px;background:white;border:1px solid;padding:10px}' +
    '.layui-layer-btn a{display:inline-block;padding:8px}</style><div id="hdTitle">本地测试课程</div>' +
    '<div class="player-shell"><div id="player"><video></video><xg-start class="xgplayer-start">播放</xg-start></div></div>' +
    '<div id="curTitle">11</div><span id="listCnt">共 3 集</span><div class="vlist">' + fixtures + "</div>" +
    script("(" + setupFixture.toString() + ")(" + JSON.stringify(test) + ");") +
    script("(function(location) {" + content + "\n})(new URL(" + JSON.stringify(fixtureUrl) + ")); void localTest();");
};
const cases = [
  { name: "existing", ack: 1, switch: 1, play: 0 },
  { name: "natural", ack: 1, switch: 1, play: 1 },
  { name: "verification", ack: 0, switch: 0, play: 0 },
  { name: "conflict", ack: 0, switch: 0, play: 0 },
  { name: "paused", saved: "paused", ack: 0, switch: 0, play: 0 },
  { name: "stopped", saved: "stopped", ack: 0, switch: 0, play: 0 },
  { name: "all", ack: 0, switch: 0, play: 0 }
];
const html = "<!doctype html><meta charset=utf-8><pre>pending</pre>" +
  script("(" + launchDriver.toString() + ")(" + JSON.stringify(cases.map(fixture)) + ");");
const testPage = path.resolve("work/qa-course.html");
fs.writeFileSync(testPage, html);
const chrome = process.env.CHROME_BIN || [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]
  .filter(Boolean)
  .map((root) => path.join(root, "Google", "Chrome", "Application", "chrome.exe"))
  .find((candidate) => fs.existsSync(candidate)) || (process.platform === "win32" ? "chrome.exe" : "google-chrome");
const output = execFileSync(chrome, [
  "--headless", "--no-first-run", "--disable-background-networking",
  "--user-data-dir=" + path.resolve("work/qa-chrome-profile"),
  "--virtual-time-budget=7000", "--dump-dom", pathToFileURL(testPage).href
], { timeout: 25_000, encoding: "utf8", maxBuffer: 6 * 1024 * 1024, stdio: ["ignore","pipe","ignore"] });
const line = output.match(/<pre>RESULT (.*?)<\/pre>/)?.[1];
if (!line) throw new Error("Chrome fixture did not report results.");
const outcomes = JSON.parse(line);
for (const { name, failure } of outcomes) console.log(name + " " + (failure || "PASS"));
if (outcomes.length !== cases.length || outcomes.some(({ failure }) => failure)) process.exitCode = 1;

