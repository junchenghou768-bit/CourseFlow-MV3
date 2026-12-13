"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { unzipSync } = require("fflate");
const { packExtension } = require("../scripts/build.cjs");

const source = path.resolve("outputs/BUCT-Course-Player");
const expectedFiles = [
  "alerts.js", "assets/notification.png", "background.js", "catalog.js", "center.js", "checkpoint.js", "content.js", "diagnostics.js", "manifest.json",
  "platform.js", "popup.css", "popup.html", "popup.js", "progress.js", "routes.js", "selectors.js", "task-state.js", "watchdog.js"
];

function fixture(t) {
  const temporaryRoot = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(temporaryRoot, "buct-release-test-"));
  t.after(() => {
    if (path.dirname(fs.realpathSync(directory)) !== temporaryRoot) throw new Error("Unexpected test directory");
    fs.rmSync(directory, { recursive: true, force: true });
  });
  for (const name of expectedFiles) {
    const target = path.join(directory, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(source, name), target);
  }
  return directory;
}

test("release contains only runtime files and the correct manifest, bytes and digest", (t) => {
  const directory = fixture(t);
  for (const name of ["work", "archives", "docs"]) {
    fs.mkdirSync(path.join(directory, name));
    fs.writeFileSync(path.join(directory, name, "fixture.txt"), "development only");
  }
  fs.writeFileSync(path.join(directory, "qa-example.cjs"), "// development only");

  const release = packExtension(directory);
  const files = unzipSync(release.zip);
  assert.deepEqual(Object.keys(files).sort(), expectedFiles);
  const manifest = JSON.parse(Buffer.from(files["manifest.json"]).toString("utf8"));
  assert.equal(manifest.version, require("../package.json").version);
  const lock = require("../package-lock.json");
  assert.equal(manifest.version, lock.version);
  assert.equal(manifest.version, lock.packages[""].version);
  assert.equal(release.name, `BUCT-Course-Player-v${manifest.version}.zip`);
  assert.equal(release.sha256, createHash("sha256").update(release.zip).digest("hex"));
  for (const name of expectedFiles) {
    assert.deepEqual(Buffer.from(files[name]), fs.readFileSync(path.join(source, name)), name);
  }
  assert.deepEqual(packExtension(directory), release);
});

test("build rejects missing runtime files and unexpected manifest dependencies", (t) => {
  const directory = fixture(t);
  const manifestPath = path.join(directory, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.content_scripts[0].js.push("work/hidden.js");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  assert.throws(() => packExtension(directory), /outside the release allowlist.*work\/hidden\.js/);

  fs.copyFileSync(path.join(source, "manifest.json"), manifestPath);
  fs.unlinkSync(path.join(directory, "selectors.js"));
  assert.throws(() => packExtension(directory), { code: "ENOENT" });
});

test("build rejects a popup with an undeclared external or local asset", (t) => {
  const directory = fixture(t);
  const popup = path.join(directory, "popup.html");
  for (const reference of ["https://example.org/styles.css", "local-debug.js"]) {
    fs.writeFileSync(popup, `<script src = "${reference}"></script>`);
    assert.throws(() => packExtension(directory), /Popup references a file outside the release allowlist/);
  }
});
