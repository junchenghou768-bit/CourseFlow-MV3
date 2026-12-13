"use strict";

const { createHash } = require("node:crypto");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { zipSync } = require("fflate");

const root = path.resolve(__dirname, "..");
const extensionDirectory = path.join(root, "outputs", "BUCT-Course-Player");
const dist = path.join(root, "dist");
const releaseFiles = [
  "manifest.json", "background.js", "popup.html", "popup.js", "popup.css", "assets/notification.png",
  "core/alerts.js", "core/diagnostics.js", "core/interaction.js", "core/media.js", "core/progress.js",
  "core/session.js", "core/site-access.js", "core/task-state.js", "core/watchdog.js",
  "adapters/buct/catalog.js", "adapters/buct/center.js", "adapters/buct/checkpoint.js", "adapters/buct/content.js",
  "adapters/buct/diagnostics.js", "adapters/buct/navigation.js", "adapters/buct/platform.js", "adapters/buct/routes.js",
  "adapters/buct/selectors.js", "adapters/buct/worker.js",
  "adapters/generic-html5/player.js", "adapters/generic-html5/content.js", "adapters/generic-html5/worker.js"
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

  // The classic worker only uses literal imports. Check their paths relative to its entry.
  const workerPath = manifest.background.service_worker;
  const imports = files[workerPath].toString("utf8").matchAll(/\bimportScripts\s*\(([^)]*)\)/g);
  for (const [, argumentsList] of imports) {
    for (const argument of argumentsList.split(",")) {
      const literal = argument.trim().match(/^["']([a-zA-Z0-9_./-]+)["']$/)?.[1];
      const reference = literal && path.posix.join(path.posix.dirname(workerPath), literal);
      if (!reference || literal.startsWith("/") || !Object.hasOwn(files, reference)) {
        throw new Error(`Worker imports a file outside the release allowlist: ${argument.trim()}`);
      }
    }
  }

  const popup = files[manifest.action.default_popup].toString("utf8");
  const popupAssets = popup.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)\s*=\s*["']([^"']+)["']/gi);
  for (const [, reference] of popupAssets) {
    if (!Object.hasOwn(files, reference)) throw new Error(`Popup references a file outside the release allowlist: ${reference}`);
  }

  const name = `CourseFlow-MV3-v${manifest.version}.zip`;
  const zip = zipSync({ ...files, LICENSE: readFileSync(path.join(root, "LICENSE")) },
    { level: 9, mtime: new Date(2026, 0, 1) });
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
