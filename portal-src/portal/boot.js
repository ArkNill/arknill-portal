/* ArkNill Portal Hub — External Anti-FOUC Boot Script (Click-Only, Zero Probing, Strict CSP) */
(function () {
  "use strict";
  var r = document.documentElement;
  try {
    var p = new URLSearchParams(window.location.search);
    var nl = function (v) {
      if (!v) return "";
      var s = String(v).trim().toLowerCase();
      return s === "ko" || s === "kr" ? "ko" : s === "en" ? "en" : "";
    };
    var nt = function (v) {
      if (!v) return "";
      var s = String(v).trim().toLowerCase();
      return s === "light" ? "light" : s === "dark" ? "dark" : "";
    };
    var lang = nl(p.get("lang"));
    var theme = nt(p.get("theme"));
    try {
      if (!lang) {
        lang =
          nl(window.localStorage.getItem("open_weight_ark_lang_v1")) ||
          nl(window.localStorage.getItem("arknill_chronicle_lang_v1"));
      }
      if (!theme) {
        theme =
          nt(window.localStorage.getItem("open_weight_ark_theme_v1")) ||
          nt(window.localStorage.getItem("arknill_chronicle_theme_v1"));
      }
    } catch (_e) {
      /* ignore restricted storage */
    }
    r.lang = lang || "en";
    r.dataset.theme = theme || "dark";
  } catch (_e) {
    r.lang = "en";
    r.dataset.theme = "dark";
  }
})();
