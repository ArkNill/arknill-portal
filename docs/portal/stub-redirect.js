/* ArkNill Portal — Allowlisted Query/Hash-Preserving Redirect Stub (Strict CSP) */
(function () {
  "use strict";
  var ALLOWED_ORIGIN = "https://arknill.github.io";
  var ALLOWED_PARAMS = {
    lang: 1,
    theme: 1,
    embed: 1,
    q: 1,
    cat: 1,
    tab: 1,
    mode: 1,
    hw: 1,
    plat: 1,
    vram: 1,
    gpus: 1,
    ram: 1,
    ctx: 1,
    os: 1,
    mac: 1,
    link: 1,
    sub: 1,
    sc: 1,
    eng: 1,
    sel: 1,
    org: 1
  };
  var meta = document.querySelector('meta[name="portal-redirect-target"]');
  var dest = meta ? String(meta.getAttribute("content") || "").trim() : "";
  var parsed;
  try {
    parsed = new URL(dest);
  } catch (e) {
    return;
  }
  if (parsed.protocol !== "https:" || parsed.origin !== ALLOWED_ORIGIN) return;
  try {
    var srcParams = new URLSearchParams(window.location.search || "");
    srcParams.forEach(function (val, key) {
      if (Object.prototype.hasOwnProperty.call(ALLOWED_PARAMS, key)) {
        parsed.searchParams.set(key, val);
      }
    });
  } catch (e) {
    /* keep base target if search parsing fails */
  }
  var h = window.location.hash || "";
  if (h && h.charAt(0) === "#") {
    parsed.hash = h;
  }
  window.location.replace(parsed.toString());
})();
