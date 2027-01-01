/* ArkNill Portal Hub — 100% Click-Only Locale & Theme Controller (Zero Probing) */
(function () {
  "use strict";

  var LANG_KEYS = ["open_weight_ark_lang_v1", "arknill_chronicle_lang_v1"];
  var THEME_KEYS = ["open_weight_ark_theme_v1", "arknill_chronicle_theme_v1"];

  function normLang(value) {
    if (!value) return "";
    var s = String(value).trim().toLowerCase();
    if (s === "ko" || s === "kr") return "ko";
    if (s === "en") return "en";
    return "";
  }

  function normTheme(value) {
    if (!value) return "";
    var s = String(value).trim().toLowerCase();
    if (s === "light") return "light";
    if (s === "dark") return "dark";
    return "";
  }

  function readStorage(keys, normalizer) {
    for (var i = 0; i < keys.length; i += 1) {
      try {
        var found = normalizer(window.localStorage.getItem(keys[i]));
        if (found) return found;
      } catch (_err) {
        return "";
      }
    }
    return "";
  }

  function writeStorage(keys, value) {
    for (var i = 0; i < keys.length; i += 1) {
      try {
        window.localStorage.setItem(keys[i], value);
      } catch (_err) {
        /* ignore restricted storage */
      }
    }
  }

  function withParams(rawHref, lang, theme, carryParams) {
    if (!carryParams) return rawHref;
    try {
      var u = new URL(rawHref, window.location.href);
      u.searchParams.set("lang", lang);
      u.searchParams.set("theme", theme);
      if (rawHref.indexOf("://") === -1) {
        return rawHref.split("?")[0] + u.search + u.hash;
      }
      return u.toString();
    } catch (_err) {
      return rawHref;
    }
  }

  function syncUrlQuery(lang, theme) {
    try {
      var u = new URL(window.location.href);
      u.searchParams.set("lang", lang);
      u.searchParams.set("theme", theme);
      window.history.replaceState(null, "", u.pathname + u.search + u.hash);
    } catch (_err) {
      /* ignore file:// or restricted history */
    }
  }

  var state = { lang: "en", theme: "dark" };

  function applyState(lang, theme, updateHistory) {
    state.lang = lang;
    state.theme = theme;

    var root = document.documentElement;
    root.lang = lang;
    root.dataset.theme = theme;

    document.title =
      lang === "ko"
        ? "ArkNill — 오픈웨이트 AI 엔지니어링 허브"
        : "ArkNill — Open-Weight AI Engineering Hub";

    var i18nNodes = document.querySelectorAll("[data-en][data-ko]");
    for (var i = 0; i < i18nNodes.length; i += 1) {
      var el = i18nNodes[i];
      el.textContent = lang === "ko" ? el.getAttribute("data-ko") : el.getAttribute("data-en");
    }

    var titleNodes = document.querySelectorAll("[data-title-en][data-title-ko]");
    for (var t = 0; t < titleNodes.length; t += 1) {
      var tel = titleNodes[t];
      tel.setAttribute("title", lang === "ko" ? tel.getAttribute("data-title-ko") : tel.getAttribute("data-title-en"));
    }

    var langButtons = document.querySelectorAll("[data-set-lang]");
    for (var b = 0; b < langButtons.length; b += 1) {
      var btn = langButtons[b];
      var active = btn.getAttribute("data-set-lang") === lang;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }

    var themeBtn = document.getElementById("portal-theme-toggle");
    if (themeBtn) {
      var nextLabel =
        theme === "dark"
          ? lang === "ko"
            ? "라이트"
            : "Light"
          : lang === "ko"
            ? "다크"
            : "Dark";
      var labelSpan = themeBtn.querySelector("[data-theme-label]");
      if (labelSpan) labelSpan.textContent = nextLabel;
      var sunIcon = themeBtn.querySelector("[data-icon-sun]");
      var moonIcon = themeBtn.querySelector("[data-icon-moon]");
      if (sunIcon) sunIcon.classList.toggle("is-hidden", theme !== "dark");
      if (moonIcon) moonIcon.classList.toggle("is-hidden", theme === "dark");
      themeBtn.setAttribute(
        "aria-label",
        theme === "dark"
          ? lang === "ko"
            ? "라이트 테마로 전환"
            : "Switch to light theme"
          : lang === "ko"
            ? "다크 테마로 전환"
            : "Switch to dark theme"
      );
    }

    var blogLinks = document.querySelectorAll("[data-blog-link]");
    for (var j = 0; j < blogLinks.length; j += 1) {
      var blink = blogLinks[j];
      var targetBlog = lang === "ko" ? blink.getAttribute("data-href-ko") : blink.getAttribute("data-href-en");
      if (targetBlog) blink.setAttribute("href", targetBlog);
    }

    var appCards = document.querySelectorAll("[data-app-card]");
    for (var c = 0; c < appCards.length; c += 1) {
      var card = appCards[c];
      var baseHref = card.getAttribute("data-base-href") || "";
      var carry = card.getAttribute("data-carry-params") === "true";
      if (baseHref) {
        card.setAttribute("href", withParams(baseHref, lang, theme, carry));
      }
    }

    if (updateHistory) {
      syncUrlQuery(lang, theme);
    }
  }

  function init() {
    var params = new URLSearchParams(window.location.search);
    var qLang = normLang(params.get("lang"));
    var qTheme = normTheme(params.get("theme"));

    var initLang = qLang || readStorage(LANG_KEYS, normLang) || "en";
    var initTheme = qTheme || readStorage(THEME_KEYS, normTheme) || "dark";

    if (qLang) writeStorage(LANG_KEYS, qLang);
    if (qTheme) writeStorage(THEME_KEYS, qTheme);

    applyState(initLang, initTheme, false);

    var langButtons = document.querySelectorAll("[data-set-lang]");
    for (var i = 0; i < langButtons.length; i += 1) {
      langButtons[i].addEventListener("click", function (ev) {
        var nextLang = normLang(ev.currentTarget.getAttribute("data-set-lang"));
        if (!nextLang || nextLang === state.lang) return;
        writeStorage(LANG_KEYS, nextLang);
        applyState(nextLang, state.theme, true);
      });
    }

    var themeBtn = document.getElementById("portal-theme-toggle");
    if (themeBtn) {
      themeBtn.addEventListener("click", function () {
        var nextTheme = state.theme === "dark" ? "light" : "dark";
        writeStorage(THEME_KEYS, nextTheme);
        applyState(state.lang, nextTheme, true);
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
