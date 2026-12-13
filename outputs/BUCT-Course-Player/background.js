"use strict";

importScripts("core/session.js", "core/task-state.js", "core/diagnostics.js", "core/alerts.js",
  "adapters/buct/routes.js", "adapters/buct/navigation.js", "adapters/buct/diagnostics.js", "adapters/buct/worker.js");

// Reuse the declarative content script order for an already-open tab.
const SCRIPT_FILES = chrome.runtime.getManifest().content_scripts[0].js;
globalThis.courseFlowSession.start({
  adapter: globalThis.buctWorker,
  diagnostics: globalThis.buctDiagnostics,
  alerts: globalThis.courseFlowAlerts,
  task: globalThis.courseFlowTask,
  scriptFiles: SCRIPT_FILES
});
