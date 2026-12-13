"use strict";

globalThis.courseFlowSiteAccess = (() => {
  function describe(address) {
    try {
      const url = new URL(address);
      if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.hostname.includes("*") ||
          url.username || url.password) return null;
      return { origin: url.origin, permission: url.protocol + "//" + url.hostname + "/*", href: url.href };
    } catch {
      return null;
    }
  }

  function create({ reservedOrigins, learningKey, webhookRevokedKey }) {
    const reserved = new Set(reservedOrigins.map((origin) => new URL(origin).hostname));

    function candidate(address) {
      const site = describe(address);
      return site && !reserved.has(new URL(site.origin).hostname) ? site : null;
    }

    async function learningOrigins() {
      const stored = (await chrome.storage.local.get(learningKey))[learningKey];
      return Array.isArray(stored) ? stored.filter((origin) => typeof origin === "string" && candidate(origin)?.origin === origin) : [];
    }

    async function granted(permission) {
      return chrome.permissions.contains({ origins: [permission] });
    }

    async function allows(site) {
      return Boolean(site && (await learningOrigins()).includes(site.origin) && await granted(site.permission));
    }

    async function setLearning(site, enabled) {
      const origins = await learningOrigins();
      if (enabled && !await granted(site.permission)) return false;
      const next = new Set(origins);
      if (enabled) next.add(site.origin);
      else next.delete(site.origin);
      await chrome.storage.local.set({ [learningKey]: [...next] });
      return true;
    }

    async function prune() {
      const origins = await learningOrigins();
      const remaining = [];
      for (const origin of origins) {
        if (await granted(candidate(origin).permission)) remaining.push(origin);
      }
      if (remaining.length !== origins.length) await chrome.storage.local.set({ [learningKey]: remaining });
    }

    async function removeIfUnused(permission, webhook) {
      if (reservedOrigins.some((origin) => origin + "/*" === permission) ||
          webhook?.permission === permission ||
          (await learningOrigins()).some((origin) => candidate(origin).permission === permission)) return;
      await chrome.permissions.remove({ origins: [permission] }).catch(() => {});
    }

    async function webhookRevoked() {
      return Boolean((await chrome.storage.local.get(webhookRevokedKey))[webhookRevokedKey]);
    }

    return Object.freeze({ candidate, allows, setLearning, prune, removeIfUnused, webhookRevoked, webhookRevokedKey, granted });
  }

  return Object.freeze({ describe, create });
})();
