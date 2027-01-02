#!/usr/bin/env python3
"""Assemble ArkNill Portal (arknill.com) static site into docs/ strictly RO from source repos."""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import html
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_REPOS_DIR = REPO_ROOT.parent
CONFIG_PATH = REPO_ROOT / "portal-config.json"
PORTAL_SRC = REPO_ROOT / "portal-src"
DOCS_DIR = REPO_ROOT / "docs"
STAGING_DIR = REPO_ROOT / ".tmp" / "docs-staging"
MANIFEST_LOCAL_PATH = REPO_ROOT / "portal-manifest.local.json"

ALL_APP_IDS = ("ark", "atlas", "xray", "timeline", "weightdock")
HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
STRICT_CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self'; "
    "img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'"
)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def git_head(repo_dir: Path) -> str:
    if not (repo_dir / ".git").exists():
        return "no-git"
    try:
        out = subprocess.check_output(
            ["git", "-C", str(repo_dir), "rev-parse", "--short=12", "HEAD"],
            stderr=subprocess.DEVNULL,
            text=True,
        )
        return out.strip()
    except Exception:
        return "unknown"


def safe_json_for_script(obj: Any) -> str:
    raw = json.dumps(obj, ensure_ascii=False, indent=2)
    return raw.replace("&", "\\u0026").replace("<", "\\u003c").replace(">", "\\u003e")


def validate_config(cfg: dict[str, Any]) -> None:
    site = cfg["site"]
    for key in ("origin", "blog_url", "blog_ko_url", "github_url"):
        val = str(site.get(key) or "")
        if not val.startswith("https://"):
            raise ValueError(f"site.{key} must start with https://, got {val!r}")
    if site.get("linkedin_url") is not None and not str(site["linkedin_url"]).startswith("https://"):
        raise ValueError("site.linkedin_url must be null or start with https://")
    for app in cfg["apps"]:
        if app["id"] not in ALL_APP_IDS:
            raise ValueError(f"unknown app id in config: {app['id']!r}")
        if not str(app.get("fallback_live_url") or "").startswith("https://"):
            raise ValueError(f"app {app['id']} fallback_live_url must start with https://")
        if not HEX_COLOR_RE.match(str(app.get("accent") or "")):
            raise ValueError(f"app {app['id']} accent must be #RRGGBB")


def icon_github_svg() -> str:
    return (
        '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'
        '<path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 '
        '0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 '
        '1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 '
        '0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 '
        '1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 '
        '0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 '
        '10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"/></svg>'
    )


def icon_blog_svg() -> str:
    return (
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        '<path d="M4 19.5A2.5 2.5 0 016.5 17H20"/>'
        '<path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z"/>'
        '<line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="11" x2="14" y2="11"/></svg>'
    )


def icon_linkedin_svg() -> str:
    return (
        '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'
        '<path d="M19 3a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h14m-.5 15.5v-5.3a3.26 3.26 0 00-3.26-3.26c-.85 '
        '0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 011.4 1.4v4.93h2.75M6.88 8.56a1.68 '
        '1.68 0 001.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 00-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z"/></svg>'
    )


def render_hub_index(cfg: dict[str, Any], portal_apps: set[str], maintenance_apps: set[str]) -> str:
    site = cfg["site"]
    apps = cfg["apps"]

    linkedin_btn = ""
    if site.get("linkedin_url"):
        li_href = html.escape(site["linkedin_url"], quote=True)
        linkedin_btn = (
            f'<a class="nav-btn" href="{li_href}" target="_blank" rel="noopener noreferrer" aria-label="LinkedIn">'
            f"{icon_linkedin_svg()}<span>LinkedIn</span></a>"
        )

    json_ld_items = []
    cards_html = []
    for pos, app in enumerate(apps, start=1):
        app_id = app["id"]
        is_portal = app_id in portal_apps
        is_maint = app_id in maintenance_apps
        span_cls = "span-half" if app.get("grid_span") == "half" else "span-third"
        accent_cls = f"accent-{app_id}"

        if is_portal:
            hosted_state = "portal"
            base_href = f"./{app_id}/"
            canonical_url = f"{site['origin']}{app['path']}"
            carry_params = "true" if app_id != "weightdock" else "false"
            rel_attrs = ""
            status_cls = "is-portal"
            status_en = "Live · arknill.com"
            status_ko = "라이브 · arknill.com"
            cta_en = "Launch →"
            cta_ko = "열기 →"
            title_en = f"Open {app['title']['en']} on arknill.com{app['path']}"
            title_ko = f"arknill.com{app['path']}에서 {app['title']['ko']} 열기"
        elif is_maint:
            hosted_state = "maintenance"
            base_href = f"./{app_id}/"
            canonical_url = f"{site['origin']}{app['path']}"
            carry_params = "false"
            rel_attrs = ""
            status_cls = "is-maintenance"
            status_en = "Hardening · Soon"
            status_ko = "보안 정비 중"
            cta_en = "Status →"
            cta_ko = "상태 안내 →"
            title_en = f"{app['title']['en']} is undergoing security hardening before public re-launch"
            title_ko = f"{app['title']['ko']} 보안·품질 정비 후 재오픈 예정"
        else:
            hosted_state = "fallback"
            base_href = app["fallback_live_url"]
            canonical_url = app["fallback_live_url"]
            carry_params = "true" if app_id != "weightdock" else "false"
            rel_attrs = ' rel="noopener noreferrer"'
            status_cls = "is-fallback"
            status_en = "Live · GitHub Pages ↗"
            status_ko = "라이브 · GitHub Pages ↗"
            cta_en = "Open Live ↗"
            cta_ko = "라이브 열기 ↗"
            title_en = f"Currently live on GitHub Pages while migrating to arknill.com{app['path']}"
            title_ko = f"arknill.com{app['path']} 이전 준비 중 · 현재 GitHub Pages 라이브로 이동"

        metric_chips = []
        for m_en, m_ko in zip(app["metrics"]["en"], app["metrics"]["ko"]):
            metric_chips.append(
                f'<span class="metric-chip" data-en="{html.escape(m_en, quote=True)}" '
                f'data-ko="{html.escape(m_ko, quote=True)}">{html.escape(m_en)}</span>'
            )

        cards_html.append(
            f"""
        <a
          class="app-card {span_cls} {accent_cls}"
          href="{html.escape(base_href, quote=True)}"
          data-app-card="{html.escape(app_id, quote=True)}"
          data-base-href="{html.escape(base_href, quote=True)}"
          data-carry-params="{carry_params}"
          data-hosted="{hosted_state}"
          data-title-en="{html.escape(title_en, quote=True)}"
          data-title-ko="{html.escape(title_ko, quote=True)}"
          title="{html.escape(title_en, quote=True)}"{rel_attrs}
        >
          <div class="card-top">
            <img class="card-emblem" src="./{html.escape(app['emblem'], quote=True)}" alt="{html.escape(app['title']['en'], quote=True)}" width="68" height="68" />
            <div class="card-badges">
              <span class="path-pill">{html.escape(app['path'])}</span>
              <span class="status-pill {status_cls}">
                <span class="status-dot" aria-hidden="true"></span>
                <span data-en="{html.escape(status_en, quote=True)}" data-ko="{html.escape(status_ko, quote=True)}">{html.escape(status_en)}</span>
              </span>
            </div>
          </div>
          <div class="card-body">
            <h2 class="card-title" data-en="{html.escape(app['title']['en'], quote=True)}" data-ko="{html.escape(app['title']['ko'], quote=True)}">{html.escape(app['title']['en'])}</h2>
            <p class="card-desc" data-en="{html.escape(app['tagline']['en'], quote=True)}" data-ko="{html.escape(app['tagline']['ko'], quote=True)}">{html.escape(app['tagline']['en'])}</p>
            <div class="card-metrics">{"".join(metric_chips)}</div>
            <div class="card-foot">
              <span class="card-repo">{html.escape(app['source_repo'])}</span>
              <span class="card-cta" data-en="{html.escape(cta_en, quote=True)}" data-ko="{html.escape(cta_ko, quote=True)}">{html.escape(cta_en)}</span>
            </div>
          </div>
        </a>"""
        )

        json_ld_items.append(
            {
                "@type": "ListItem",
                "position": pos,
                "name": app["title"]["en"],
                "description": app["tagline"]["en"],
                "url": canonical_url,
            }
        )

    json_ld = safe_json_for_script(
        {
            "@context": "https://schema.org",
            "@type": "CollectionPage",
            "name": "ArkNill — Open-Weight AI Engineering Hub",
            "url": f"{site['origin']}/",
            "description": "Local-first open-weight AI engineering tools: Model Ark, Architecture Atlas, Layer X-Ray, LLM Timeline & Wiki, and WeightDock Preflight IDE.",
            "inLanguage": ["en", "ko"],
            "license": f"{site['origin']}/LICENSE.txt",
            "creator": {
                "@type": "Person",
                "name": site["name"],
                "url": site["github_url"],
            },
            "mainEntity": {
                "@type": "ItemList",
                "itemListElement": json_ld_items,
            },
        }
    )

    return f"""<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="{STRICT_CSP}" />
  <title>ArkNill — Open-Weight AI Engineering Hub</title>
  <meta name="description" content="Local-first open-weight AI tools: Model Ark (526 models · 22 engines), Architecture Atlas (42 families · 113 papers), Layer X-Ray (129 safetensors), LLM Timeline (1943–2026), and WeightDock Preflight IDE." />
  <link rel="canonical" href="{html.escape(site['origin'], quote=True)}/" />
  <link rel="icon" type="image/svg+xml" href="./favicon.svg" />
  <link rel="icon" href="./favicon.ico" sizes="32x32 64x64" />
  <link rel="alternate" type="text/plain" href="./llms.txt" title="LLMs Guide" />

  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="ArkNill" />
  <meta property="og:title" content="ArkNill — Open-Weight AI Engineering Hub" />
  <meta property="og:description" content="Local-first tools for hardware matching, architecture anatomy, safetensors dissection, LLM history, and GGUF/Safetensors/LoRA preflight." />
  <meta property="og:url" content="{html.escape(site['origin'], quote=True)}/" />
  <meta property="og:image" content="{html.escape(site['origin'], quote=True)}/portal/og-portal.png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="ArkNill — Open-Weight AI Engineering Hub" />
  <meta name="twitter:description" content="Model Ark · Architecture Atlas · Layer X-Ray · LLM Timeline · WeightDock — Zero Tracking, 100% Click-Only." />
  <meta name="twitter:image" content="{html.escape(site['origin'], quote=True)}/portal/og-portal.png" />

  <script type="application/ld+json">
{json_ld}
  </script>
  <script src="./portal/boot.js"></script>
  <link rel="stylesheet" href="./portal/portal.css" />
</head>
<body>
  <header class="portal-header">
    <div class="header-inner">
      <a class="brand-link" href="./">
        <img class="brand-mark" src="./favicon.svg" alt="ArkNill" width="28" height="28" />
        <span>ArkNill</span>
        <span class="brand-domain">{html.escape(site['domain'])}</span>
      </a>
      <nav class="header-controls" aria-label="Primary links and display preferences">
        {linkedin_btn}
        <a class="nav-btn" href="{html.escape(site['github_url'], quote=True)}" target="_blank" rel="noopener noreferrer" aria-label="GitHub">
          {icon_github_svg()}
          <span>GitHub</span>
        </a>
        <a
          class="nav-btn"
          href="{html.escape(site['blog_url'], quote=True)}"
          rel="noopener noreferrer"
          data-blog-link="true"
          data-href-en="{html.escape(site['blog_url'], quote=True)}"
          data-href-ko="{html.escape(site['blog_ko_url'], quote=True)}"
          aria-label="Blog"
        >
          {icon_blog_svg()}
          <span data-en="Blog" data-ko="블로그">Blog</span>
        </a>
        <span class="header-divider" aria-hidden="true"></span>
        <div class="lang-switch" role="group" aria-label="Language">
          <button type="button" class="lang-btn" data-set-lang="en" aria-pressed="true">EN</button>
          <button type="button" class="lang-btn" data-set-lang="ko" aria-pressed="false">KO</button>
        </div>
        <button type="button" class="theme-btn" id="portal-theme-toggle" aria-label="Switch to light theme">
          <svg data-icon-sun viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>
          </svg>
          <svg data-icon-moon class="is-hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/>
          </svg>
          <span data-theme-label>Light</span>
        </button>
      </nav>
    </div>
  </header>

  <main class="portal-main">
    <section class="hero">
      <div class="hero-eyebrow" data-en="ARKNILL.COM · OPEN-WEIGHT AI LAB" data-ko="ARKNILL.COM · 오픈웨이트 AI 랩">ARKNILL.COM · OPEN-WEIGHT AI LAB</div>
      <h1 class="hero-title" data-en="Open-Weight AI Engineering Hub" data-ko="오픈웨이트 AI 엔지니어링 허브">Open-Weight AI Engineering Hub</h1>
      <p
        class="hero-subtitle"
        data-en="Local-first tools for hardware matching, architecture anatomy, safetensors dissection, LLM history, and weight preflight — zero tracking, 100% click-only."
        data-ko="로컬 PC 사양 매칭, 아키텍처 도감, 실물 safetensors 해부, LLM 연대기, 가중치 프리플라이트를 한곳에 모은 로컬 우선 오픈웨이트 허브 — 추적 0%, 100% 클릭식."
      >Local-first tools for hardware matching, architecture anatomy, safetensors dissection, LLM history, and weight preflight — zero tracking, 100% click-only.</p>
    </section>

    <section class="app-grid" aria-label="Applications">{"".join(cards_html)}
    </section>

    <noscript>
      <p class="noscript-note">
        JavaScript is optional here — all application links and <a href="./llms.txt">llms.txt</a> work directly without JS.
      </p>
    </noscript>
  </main>

  <footer class="portal-footer">
    <div class="footer-inner">
      <div class="footer-principles" data-en="Zero Tracking · Zero 3P CDN · 100% Click-Only" data-ko="추적 0% · 외부 CDN 0% · 100% 클릭식">Zero Tracking · Zero 3P CDN · 100% Click-Only</div>
      <div class="footer-links">
        <a
          href="{html.escape(site['blog_url'], quote=True)}"
          rel="noopener noreferrer"
          data-blog-link="true"
          data-href-en="{html.escape(site['blog_url'], quote=True)}"
          data-href-ko="{html.escape(site['blog_ko_url'], quote=True)}"
          data-en="Blog &amp; Portfolio"
          data-ko="블로그 · 포트폴리오"
        >Blog &amp; Portfolio</a>
        <a href="{html.escape(site['github_url'], quote=True)}" target="_blank" rel="noopener noreferrer">GitHub</a>
        <a href="./llms.txt">llms.txt</a>
        <a href="./LICENSE.txt">MITNC-1.0</a>
        <a href="mailto:{html.escape(site['contact_email'], quote=True)}">{html.escape(site['contact_email'])}</a>
      </div>
    </div>
  </footer>

  <script src="./portal/portal.js" defer></script>
</body>
</html>
"""


def render_redirect_stub(app: dict[str, Any], site: dict[str, Any]) -> str:
    """Emit a temporary noindex query/hash-preserving redirect stub with strict CSP."""
    target = app["fallback_live_url"]
    title = app["title"]["en"]
    app_path = app["path"]
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="{STRICT_CSP}" />
  <meta name="robots" content="noindex, nofollow" />
  <meta name="portal-stub" content="prelaunch-redirect" />
  <meta name="portal-redirect-target" content="{html.escape(target, quote=True)}" />
  <title>{html.escape(title)} — Redirecting to live app</title>
  <link rel="canonical" href="{html.escape(target, quote=True)}" />
  <link rel="icon" type="image/svg+xml" href="../favicon.svg" />
  <link rel="stylesheet" href="../portal/stub.css" />
  <script src="../portal/stub-redirect.js"></script>
</head>
<body>
  <div class="box">
    <h1>{html.escape(title)}</h1>
    <p><code>{html.escape(site['domain'])}{html.escape(app_path)}</code> is currently migrating to the unified portal. Forwarding you to the live app with your route parameters intact.</p>
    <div class="actions">
      <a class="btn" href="{html.escape(target, quote=True)}" rel="noopener noreferrer">Continue to {html.escape(title)} ↗</a>
      <a class="sub" href="../">Back to Hub</a>
    </div>
  </div>
</body>
</html>
"""


def render_maintenance_stub(app: dict[str, Any], site: dict[str, Any]) -> str:
    """Emit a temporary noindex maintenance notice page with strict CSP (0 inline JS/CSS)."""
    title = app["title"]["en"]
    app_path = app["path"]
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="{STRICT_CSP}" />
  <meta name="robots" content="noindex, nofollow" />
  <meta name="portal-stub" content="maintenance" />
  <title>{html.escape(title)} — Maintenance</title>
  <link rel="icon" type="image/svg+xml" href="../favicon.svg" />
  <link rel="stylesheet" href="../portal/stub.css" />
</head>
<body>
  <div class="box">
    <h1>{html.escape(title)}</h1>
    <p><code>{html.escape(site['domain'])}{html.escape(app_path)}</code> is temporarily undergoing security hardening and portal integration. Please check back shortly.</p>
    <div class="actions">
      <a class="btn" href="../">Back to ArkNill Hub</a>
    </div>
  </div>
</body>
</html>
"""


def render_llms_txt(cfg: dict[str, Any], portal_apps: set[str], maintenance_apps: set[str]) -> str:
    site = cfg["site"]
    lines = [
        "# ArkNill — Open-Weight AI Engineering Hub",
        "",
        f"> Unified static portal at {site['origin']}/ hosting local-first open-weight AI engineering tools. Zero tracking, zero 3P CDNs, 100% click-only.",
        "",
        "## Applications",
    ]
    for app in cfg["apps"]:
        app_id = app["id"]
        if app_id in portal_apps:
            url = f"{site['origin']}{app['path']}"
            tag = ""
        elif app_id in maintenance_apps:
            url = f"{site['origin']}{app['path']}"
            tag = " (temporarily in maintenance for security hardening)"
        else:
            url = app["fallback_live_url"]
            tag = " (migrating to portal; currently live on GitHub Pages)"
        lines.append(f"- [{app['title']['en']}]({url}): {app['tagline']['en']}{tag}")

    ark_llms = (
        f"{site['origin']}/ark/llms.txt"
        if "ark" in portal_apps
        else "https://arknill.github.io/open-weight-model-ark-202612/llms.txt"
    )
    lines.extend(
        [
            "",
            "## Sub-Indexes & Independent Blog",
            f"- [Blog & Portfolio]({site['blog_url']}): Long-form engineering write-ups & lab measurements.",
            f"- [Blog llms.txt]({site['blog_url']}llms.txt)",
            f"- [Model Ark llms.txt]({ark_llms})",
        ]
    )
    if "ark" in portal_apps:
        lines.append(
            f"- [Model Ark LLM Delta]({site['origin']}/ark/data/llms-delta.json) & "
            f"[Slug Lookup]({site['origin']}/ark/data/llms-lookup.json)"
        )
    if "timeline" in portal_apps:
        lines.append(f"- [LLM Timeline llms.txt]({site['origin']}/timeline/llms.txt)")
    elif "timeline" not in maintenance_apps:
        lines.append("- [LLM Timeline llms.txt](https://arknill.github.io/llm-chronicle/llms.txt)")

    lines.extend(
        [
            "",
            "## Metadata",
            f"- GitHub: {site['github_url']}",
            f"- License: MITNC-1.0 ({site['origin']}/LICENSE.txt)",
            f"- Contact: {site['contact_email']}",
            "",
        ]
    )
    return "\n".join(lines)


def render_sitemap_xml(cfg: dict[str, Any], portal_apps: set[str]) -> str:
    site = cfg["site"]
    today = dt.date.today().isoformat()
    urls = [f"{site['origin']}/"]
    for app in cfg["apps"]:
        if app["id"] in portal_apps:
            urls.append(f"{site['origin']}{app['path']}")

    entries = "\n".join(
        f"  <url>\n    <loc>{html.escape(u)}</loc>\n    <lastmod>{today}</lastmod>\n  </url>"
        for u in urls
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{entries}\n"
        "</urlset>\n"
    )


def assert_safe_regular_path(src_root: Path, candidate: Path, *, require_file: bool = False) -> None:
    if src_root.is_symlink():
        raise RuntimeError(f"[SYMLINK BLOCKED] Source root is a symlink: {src_root}")
    if candidate.is_symlink():
        raise RuntimeError(f"[SYMLINK BLOCKED] Refusing to follow symlink: {candidate}")
    resolved_root = src_root.resolve()
    resolved = candidate.resolve()
    if not resolved.is_relative_to(resolved_root):
        raise RuntimeError(f"[PATH ESCAPE BLOCKED] {candidate} resolves outside {resolved_root}")
    if require_file and not resolved.is_file():
        raise RuntimeError(f"[NON-REGULAR FILE BLOCKED] Expected regular file: {candidate}")


def copy_file_strict(src_root: Path, src_file: Path, dst_file: Path) -> None:
    assert_safe_regular_path(src_root, src_file, require_file=True)
    dst_file.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_file, dst_file, follow_symlinks=False)


def copy_tree_clean(src: Path, dst: Path, exclude_top: set[str] | None = None) -> int:
    exclude = exclude_top or set()
    assert_safe_regular_path(src, src)
    dst.mkdir(parents=True, exist_ok=True)
    count = 0

    def walk_copy(cur_src: Path, cur_dst: Path, depth: int) -> None:
        nonlocal count
        for item in sorted(cur_src.iterdir()):
            if depth == 0 and item.name in exclude:
                continue
            assert_safe_regular_path(src, item)
            target = cur_dst / item.name
            if item.is_dir():
                target.mkdir(parents=True, exist_ok=True)
                walk_copy(item, target, depth + 1)
            else:
                assert_safe_regular_path(src, item, require_file=True)
                shutil.copy2(item, target, follow_symlinks=False)
                count += 1

    walk_copy(src, dst, 0)
    return count


def verify_portal_base(html_path: Path, expected_prefix: str, label: str) -> None:
    text = html_path.read_text(encoding="utf-8")
    if expected_prefix not in text:
        raise RuntimeError(
            f"[BASE MISMATCH] {label} ({html_path.name}) does not reference '{expected_prefix}'. "
            f"Build the source repo with portal base before assembling in full mode."
        )


def assemble(
    mode: str,
    portal_apps: set[str],
    maintenance_apps: set[str],
    repos_dir: Path,
    *,
    ark_dist_override: Path | None = None,
    timeline_dist_override: Path | None = None,
) -> dict[str, Any]:
    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    validate_config(cfg)
    site = cfg["site"]
    apps_by_id = {a["id"]: a for a in cfg["apps"]}

    overlap = portal_apps.intersection(maintenance_apps)
    if overlap:
        raise RuntimeError(f"Apps cannot be both portal-hosted and maintenance: {sorted(overlap)}")

    if STAGING_DIR.exists():
        shutil.rmtree(STAGING_DIR)
    STAGING_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Copy static portal root assets (symlink-checked)
    for name in ("CNAME", ".nojekyll", "robots.txt", "favicon.svg", "favicon.ico"):
        src = PORTAL_SRC / name
        if not src.exists():
            raise FileNotFoundError(f"Missing required portal asset: {src}")
        copy_file_strict(PORTAL_SRC, src, STAGING_DIR / name)
    copy_file_strict(REPO_ROOT, REPO_ROOT / "LICENSE", STAGING_DIR / "LICENSE.txt")
    copy_tree_clean(PORTAL_SRC / "portal", STAGING_DIR / "portal")

    # 2. Generate Hub index.html, llms.txt, sitemap.xml
    (STAGING_DIR / "index.html").write_text(
        render_hub_index(cfg, portal_apps, maintenance_apps), encoding="utf-8"
    )
    (STAGING_DIR / "llms.txt").write_text(
        render_llms_txt(cfg, portal_apps, maintenance_apps), encoding="utf-8"
    )
    (STAGING_DIR / "sitemap.xml").write_text(render_sitemap_xml(cfg, portal_apps), encoding="utf-8")

    # 3. Assemble each app or emit stub
    manifest_apps: dict[str, Any] = {}

    def emit_stub(app_id: str) -> None:
        dst = STAGING_DIR / app_id
        dst.mkdir(parents=True, exist_ok=True)
        if app_id in maintenance_apps:
            (dst / "index.html").write_text(render_maintenance_stub(apps_by_id[app_id], site), encoding="utf-8")
            manifest_apps[app_id] = {"hosted": "maintenance"}
        else:
            (dst / "index.html").write_text(render_redirect_stub(apps_by_id[app_id], site), encoding="utf-8")
            manifest_apps[app_id] = {"hosted": "fallback", "target": apps_by_id[app_id]["fallback_live_url"]}

    # 3a. Open-Weight Model Ark suite
    ark_suite_requested = portal_apps.intersection({"ark", "atlas", "xray"})
    if ark_suite_requested:
        if ark_suite_requested != {"ark", "atlas", "xray"}:
            raise RuntimeError("ark, atlas, and xray share a single Vite bundle and must be enabled together.")
        ark_repo = repos_dir / "open-weight-model-ark-202612"
        assert_safe_regular_path(repos_dir, ark_repo)
        if ark_dist_override is not None:
            ark_dist = ark_dist_override
            assert_safe_regular_path(ark_dist, ark_dist)
        else:
            ark_dist = ark_repo / "dist"
            assert_safe_regular_path(ark_repo, ark_dist)
        if not (ark_dist / "index.html").exists():
            raise FileNotFoundError(f"Missing Ark dist build: {ark_dist}")
        for rel_html in ("index.html", "atlas/index.html", "xray/index.html"):
            assert_safe_regular_path(ark_dist, ark_dist / rel_html, require_file=True)
        verify_portal_base(ark_dist / "index.html", "/ark/assets/", "Ark index.html")
        verify_portal_base(ark_dist / "atlas" / "index.html", "/ark/assets/", "Atlas index.html")
        verify_portal_base(ark_dist / "xray" / "index.html", "/ark/assets/", "X-Ray index.html")

        ark_count = copy_tree_clean(ark_dist, STAGING_DIR / "ark", exclude_top={"atlas", "xray"})
        copy_file_strict(ark_dist, ark_dist / "atlas" / "index.html", STAGING_DIR / "atlas" / "index.html")
        copy_file_strict(ark_dist, ark_dist / "xray" / "index.html", STAGING_DIR / "xray" / "index.html")
        ark_sha = git_head(ark_repo)
        manifest_apps["ark"] = {"hosted": "portal", "source_git": ark_sha, "files": ark_count}
        manifest_apps["atlas"] = {"hosted": "portal", "source_git": ark_sha, "files": 1, "hoisted_from": "ark"}
        manifest_apps["xray"] = {"hosted": "portal", "source_git": ark_sha, "files": 1, "hoisted_from": "ark"}
    else:
        for app_id in ("ark", "atlas", "xray"):
            emit_stub(app_id)

    # 3b. LLM Timeline
    if "timeline" in portal_apps:
        tl_repo = repos_dir / "llm-chronicle"
        assert_safe_regular_path(repos_dir, tl_repo)
        if timeline_dist_override is not None:
            tl_dist = timeline_dist_override
            assert_safe_regular_path(tl_dist, tl_dist)
        else:
            tl_dist = tl_repo / "dist"
            assert_safe_regular_path(tl_repo, tl_dist)
        if not (tl_dist / "index.html").exists():
            raise FileNotFoundError(f"Missing Timeline dist build: {tl_dist}")
        assert_safe_regular_path(tl_dist, tl_dist / "index.html", require_file=True)
        verify_portal_base(tl_dist / "index.html", "/timeline/assets/", "Timeline index.html")
        tl_count = copy_tree_clean(tl_dist, STAGING_DIR / "timeline")
        manifest_apps["timeline"] = {"hosted": "portal", "source_git": git_head(tl_repo), "files": tl_count}
    else:
        emit_stub("timeline")

    # 3c. WeightDock
    if "weightdock" in portal_apps:
        wd_repo = repos_dir / "weightdock"
        assert_safe_regular_path(repos_dir, wd_repo)
        wd_docs = wd_repo / "docs"
        if not (wd_docs / "index.html").exists():
            raise FileNotFoundError(f"Missing WeightDock docs build: {wd_docs}")
        wd_count = copy_tree_clean(wd_docs, STAGING_DIR / "weightdock", exclude_top={".nojekyll"})
        wd_license = wd_repo / "LICENSE"
        if wd_license.exists():
            copy_file_strict(wd_repo, wd_license, STAGING_DIR / "weightdock" / "LICENSE.txt")
            wd_count += 1
        manifest_apps["weightdock"] = {"hosted": "portal", "source_git": git_head(wd_repo), "files": wd_count}
    else:
        emit_stub("weightdock")

    # 4. Safe backup-and-swap replace docs/
    prev_docs = STAGING_DIR.parent / "docs-prev"
    if prev_docs.exists():
        shutil.rmtree(prev_docs)
    moved_prev = False
    try:
        if DOCS_DIR.exists():
            shutil.move(str(DOCS_DIR), str(prev_docs))
            moved_prev = True
        shutil.move(str(STAGING_DIR), str(DOCS_DIR))
    except Exception:
        if moved_prev and prev_docs.exists() and not DOCS_DIR.exists():
            shutil.move(str(prev_docs), str(DOCS_DIR))
        raise
    else:
        if moved_prev and prev_docs.exists():
            shutil.rmtree(prev_docs)

    # 5. Full local audit manifest (gitignored — 100% file SHA-256 & byte-size coverage)
    all_files = sorted(p for p in DOCS_DIR.rglob("*") if p.is_file())
    manifest = {
        "assembled_at_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "mode": mode,
        "portal_apps": sorted(portal_apps),
        "maintenance_apps": sorted(maintenance_apps),
        "total_files": len(all_files),
        "llms_txt_bytes": (DOCS_DIR / "llms.txt").stat().st_size,
        "apps": manifest_apps,
        "checksums": {
            str(p.relative_to(DOCS_DIR)): {
                "bytes": p.stat().st_size,
                "sha256": sha256_file(p),
            }
            for p in all_files
        },
    }
    MANIFEST_LOCAL_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return manifest


def parse_args(argv: list[str]) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="Assemble ArkNill Portal static output into docs/")
    ap.add_argument(
        "--mode",
        choices=("prelaunch", "full", "safe-hub"),
        default="safe-hub",
        help="safe-hub = Hub + Ark/Atlas/X-Ray live bridges, Timeline/WeightDock maintenance; prelaunch = +/weightdock/; full = all 5 native",
    )
    ap.add_argument("--portal-apps", default="", help="Comma-separated natively hosted apps")
    ap.add_argument("--maintenance-apps", default="", help="Comma-separated apps showing maintenance stubs")
    ap.add_argument("--repos-dir", type=Path, default=DEFAULT_REPOS_DIR)
    ap.add_argument(
        "--ark-dist",
        type=Path,
        default=None,
        help="Optional isolated portal-mode dist/ path for open-weight-model-ark-202612 (keeps source repo RO)",
    )
    ap.add_argument(
        "--timeline-dist",
        type=Path,
        default=None,
        help="Optional isolated portal-mode dist/ path for llm-chronicle (keeps source repo RO)",
    )
    return ap.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    if args.portal_apps.strip():
        portal_apps = {x.strip() for x in args.portal_apps.split(",") if x.strip()}
    elif args.mode == "full":
        portal_apps = set(ALL_APP_IDS)
    elif args.mode == "prelaunch":
        portal_apps = {"weightdock"}
    else:
        portal_apps = set()

    if args.maintenance_apps.strip():
        maintenance_apps = {x.strip() for x in args.maintenance_apps.split(",") if x.strip()}
    elif args.mode == "safe-hub":
        maintenance_apps = {"timeline", "weightdock"}
    else:
        maintenance_apps = set()

    unknown = (portal_apps | maintenance_apps) - set(ALL_APP_IDS)
    if unknown:
        print(f"ERROR: unknown app ids: {sorted(unknown)}", file=sys.stderr)
        return 2

    manifest = assemble(
        args.mode,
        portal_apps,
        maintenance_apps,
        args.repos_dir.resolve(),
        ark_dist_override=args.ark_dist,
        timeline_dist_override=args.timeline_dist,
    )
    print(
        f"ASSEMBLE OK: mode={manifest['mode']} portal_apps={manifest['portal_apps']} "
        f"maintenance_apps={manifest['maintenance_apps']} total_files={manifest['total_files']} "
        f"llms_txt={manifest['llms_txt_bytes']}B"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
