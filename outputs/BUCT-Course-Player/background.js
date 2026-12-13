"use strict";

importScripts("core/session.js", "core/task-state.js", "core/diagnostics.js", "core/alerts.js", "core/site-access.js",
  "adapters/buct/routes.js", "adapters/buct/navigation.js", "adapters/buct/diagnostics.js", "adapters/buct/worker.js",
  "adapters/generic-html5/worker.js");

// Reuse the declarative content script order for an already-open tab.
const SCRIPT_FILES = chrome.runtime.getManifest().content_scripts[0].js;
globalThis.courseFlowSession.start({
  adapter: globalThis.buctWorker,
  diagnostics: globalThis.buctDiagnostics,
  alerts: globalThis.courseFlowAlerts,
  task: globalThis.courseFlowTask,
  scriptFiles: SCRIPT_FILES,
  fallback: {
    adapter: globalThis.genericHtml5Worker,
    diagnostics: globalThis.courseFlowDiagnostics.create({ phases: ["ready", "playing", "ending", "manualPlay", "watchdog"] }),
    scriptFiles: [...SCRIPT_FILES.filter((file) => file.startsWith("core/")),
      "adapters/generic-html5/player.js", "adapters/generic-html5/content.js"]
  },
  access: globalThis.courseFlowSiteAccess.create({
    reservedOrigins: [globalThis.buctWorker.origin],
    learningKey: "courseFlowLearningOrigins",
    webhookRevokedKey: "courseFlowWebhookRevoked"
  })
});
