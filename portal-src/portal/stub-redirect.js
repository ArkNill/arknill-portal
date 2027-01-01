/* ArkNill Portal — Allowlisted Query/Hash-Preserving Redirect Stub (Strict CSP) */
(function () {
  "use strict";
  var ALLOWED_PREFIX = "https://arknill.github.io/";
  var meta = document.querySelector('meta[name="portal-redirect-target"]');
  var dest = meta ? String(meta.getAttribute("content") || "") : "";
  if (dest.indexOf(ALLOWED_PREFIX) !== 0) return;
  var q = window.location.search || "";
  var h = window.location.hash || "";
  window.location.replace(dest + q + h);
})();
