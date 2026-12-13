"use strict";

const { createHash } = require("node:crypto");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { zipSync } = require("fflate");

const root = path.resolve(__dirname, "..");
const extensionDirectory = path.join(root, "outputs", "BUCT-Course-Player");
const dist = path.join(root, "dist");
const releaseFiles = [
  "manifest.json", "background.js", "selectors.js", "routes.js", "task-state.js", "diagnostics.js", "alerts.js",
  "assets/notification.png", "checkpoint.js", "platform.js",
  "progress.js", "watchdog.js", "content.js", "catalog.js", "center.js", "popup.html", "popup.js", "popup.css"
];

function packExtension(source) {
  const files = Object.fromEntries(releaseFiles.map((name) => [name, readFileSync(path.join(source, name))]));
  const manifest = JSON.parse(files["manifest.json"].toString("utf8"));
  if (manifest.manifest_version !== 3 || !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    throw new Error("Expected Manifest V3 and a three-part extension version.");
  }

  const references = [manifest.background?.service_worker, manifest.action?.default_popup,
    ...(manifest.content_scripts ?? []).flatMap(({ js = [], css = [] }) => [...js, ...css])];
  for (const reference of references) {
    if (typeof reference !== "string" || !Object.hasOwn(files, reference)) {
      throw new Error(`Manifest references a file outside the release allowlist: ${reference}`);
    }
  }

  const popup = files[manifest.action.default_popup].toString("utf8");
  const popupAssets = popup.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)\s*=\s*["']([^"']+)["']/gi);
  for (const [, reference] of popupAssets) {
    if (!Object.hasOwn(files, reference)) throw new Error(`Popup references a file outside the release allowlist: ${reference}`);
  }

  const name = `BUCT-Course-Player-v${manifest.version}.zip`;
  const zip = zipSync(files, { level: 9, mtime: new Date(2026, 0, 1) });
  const sha256 = createHash("sha256").update(zip).digest("hex");
  return { name, zip, sha256 };
}

if (require.main === module) {
  const { name, zip, sha256 } = packExtension(extensionDirectory);
  mkdirSync(dist, { recursive: true });
  writeFileSync(path.join(dist, name), zip);
  writeFileSync(path.join(dist, `${name}.sha256`), `${sha256}  ${name}\n`);
  console.log(`dist/${name}\nSHA-256 ${sha256}`);
}

module.exports = { packExtension };
