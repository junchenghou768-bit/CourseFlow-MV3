"use strict";

(() => {
  const url = new URL(location.href);
  if (url.origin !== "https://jjfz.buct.edu.cn" || url.pathname !== "/jjfz/play") return;
  const { player: dom, labels, text } = globalThis.buctDom;

  function visible(element) {
    if (!element?.isConnected || !element.getClientRects().length) return false;
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    if (!style) return false;
    return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  }

  function uncovered(element) {
    if (!visible(element)) return false;
    const rect = element.getBoundingClientRect();
    return hit(element, rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  function hit(element, x, y) {
    const owner = element.ownerDocument;
    if (!element.contains(owner.elementFromPoint(x, y))) return false;
    const frame = owner.defaultView.frameElement;
    if (!frame) return true;
    const rect = frame.getBoundingClientRect();
    const scaleX = rect.width / (frame.offsetWidth || rect.width);
    const scaleY = rect.height / (frame.offsetHeight || rect.height);
    return hit(frame, rect.left + (frame.clientLeft + x) * scaleX,
      rect.top + (frame.clientTop + y) * scaleY);
  }

  function playerFrames() {
    return [...document.querySelectorAll(dom.frames)].filter(visible);
  }

  function playerDocuments() {
    return [document, ...playerFrames().map((frame) => frame.contentDocument).filter(Boolean)];
  }

  function media() {
    for (const owner of playerDocuments()) {
      const candidates = owner.querySelectorAll(owner === document ? dom.topVideo : dom.frameVideo);
      if (candidates.length === 1) return candidates[0];
      if (candidates.length > 1) return null;
    }
    return null;
  }

  function sameCourse(link) {
    return link.origin === url.origin && link.pathname === url.pathname &&
      ["v_id", "r", "stg"].every((key) => link.searchParams.get(key) === url.searchParams.get(key));
  }

  function playlist() {
    const entries = [...document.querySelectorAll(dom.rows)].map((row) => {
      const link = row.parentElement;
      const target = new URL(link.href);
      const id = target.searchParams.get("r_id");
      return {
        id: sameCourse(target) && ["", "_self"].includes(link.target) ? id : null,
        active: row.classList.contains(dom.activeClass),
        completed: Boolean(row.querySelector(dom.completionMark)),
        known: !row.querySelector(dom.unknownMark),
        name: text(row.querySelector(dom.episodeName)),
        link
      };
    });
    const total = text(document.querySelector(dom.total)).match(dom.episodeCount);
    const selected = entries.filter((entry) => entry.active);
    const current = selected[0];
    const requested = url.searchParams.getAll("r_id");
    const matchesPage = requested.length === 1
      ? current?.id === requested[0]
      : requested.length === 0 && current?.name === text(document.querySelector(dom.currentEpisode));
    const ready = Boolean(total && Number(total[1]) === entries.length && selected.length === 1 &&
      matchesPage &&
      new Set(entries.map(({ id }) => id)).size === entries.length &&
      entries.every(({ id, name, known }) => id && name && known));
    return { entries, current, ready };
  }

  function finishButton(dialog) {
    if (!dialog.matches(dom.finishDialog)) return null;
    const title = dialog.querySelector(dom.dialogTitle);
    const content = dialog.querySelector(dom.dialogContent);
    if (text(title) !== labels.finishTitle || title.children.length ||
        !labels.finishMessage.test(text(content)) || content.children.length || dialog.querySelector(dom.finishExcluded)) {
      return null;
    }
    const actions = dialog.querySelector(dom.dialogActions);
    const button = actions?.firstElementChild;
    if (actions?.children.length !== 1 || !button?.matches(dom.finishButton) ||
        text(button) !== labels.confirm || !uncovered(button)) return null;
    return button;
  }

  function isFullscreenOverlay(element) {
    if (element.matches(dom.overlayExcluded) || !visible(element)) return false;
    const owner = element.ownerDocument;
    if (owner.defaultView.getComputedStyle(element).position !== "fixed") return false;
    const rect = element.getBoundingClientRect();
    return rect.left <= 2 && rect.top <= 2 &&
      rect.right >= owner.documentElement.clientWidth - 2 &&
      rect.bottom >= owner.documentElement.clientHeight - 2;
  }

  function pageDialog() {
    const dialogs = [
      ...new Set([
        ...playerDocuments().flatMap((owner) => [
          ...[...owner.querySelectorAll(dom.dialogs)].filter(visible),
          ...[...owner.querySelectorAll(dom.overlayRoots)].filter(isFullscreenOverlay)
        ])
      ])
    ].filter((element, _, all) => !all.some((other) => other !== element && other.contains(element)));
    if (!dialogs.length) return null;
    if (dialogs.length === 1) {
      const [dialog] = dialogs;
      const button = finishButton(dialog);
      if (button) return { kind: "finish", button };
      const controls = [...dialog.querySelectorAll(dom.resumeButtons)].filter(visible);
      const buttons = controls.map(text);
      if (labels.resumeMessage.test(text(dialog)) && buttons.length === 2 &&
          buttons.includes(labels.restart) && buttons.includes(labels.resume)) {
        const panel = dialog.firstElementChild;
        const actions = panel?.lastElementChild;
        const standard = isFullscreenOverlay(dialog) && dialog.children.length === 1 && panel?.children.length === 3 &&
          actions?.children.length === 2 && controls.every((control) =>
            control.parentElement === actions && control.matches(dom.resumeButton)) && !dialog.querySelector(dom.resumeExcluded);
        return { kind: "resume", button: standard ? controls.find((control) => text(control) === labels.resume) : null };
      }
      if (isFullscreenOverlay(dialog)) {
        const checkpoint = globalThis.LongVideoCheckpointHandler.recognize(dialog, text);
        if (checkpoint) return checkpoint;
      }
    }
    return { kind: "blocked", count: dialogs.length };
  }

  function speedOptions() {
    // The site bundle renders this list only when its playback-rate setting is enabled.
    const owner = media()?.ownerDocument ?? document;
    const scope = owner === document ? dom.scope : "";
    return [...owner.querySelectorAll(scope + dom.rateOptions)]
      .map((element) => ({ element, rate: Number(element.getAttribute("rate")) }))
      .filter(({ rate }) => Number.isFinite(rate) && rate > 0)
      .sort((first, second) => second.rate - first.rate);
  }

  function playControl() {
    const owner = media()?.ownerDocument ?? document;
    const scope = owner === document ? dom.scope : "";
    const center = owner.querySelector(scope + dom.playOverlay);
    const bar = owner.querySelector(scope + dom.playBar);
    if (uncovered(center)) return { button: center, source: "中央三角按钮" };
    if (uncovered(bar)) return { button: bar, source: "控制栏播放按钮" };
    return null;
  }

  globalThis.buctPlatform = Object.freeze({
    DIALOGS: dom.dialogs, playlist, pageDialog, speedOptions, playControl, isFullscreenOverlay, playerDocuments,
    checkpointReady: (button) => !button.matches(dom.disabled) && uncovered(button),
    inaccessiblePlayerFrame: () => playerFrames().some((frame) => !frame.contentDocument),
    directoryReturn: () => globalThis.buctRoutes.read(document.querySelector(dom.returnLink)?.href),
    course: () => text(document.querySelector(dom.title)),
    episode: () => text(document.querySelector(dom.currentEpisode)),
    media
  });
})();
