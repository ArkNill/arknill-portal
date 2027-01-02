#!/usr/bin/env python3
"""Playwright E2E & visual verification for assembled ArkNill Portal (docs/)."""

from __future__ import annotations

import argparse
import functools
import http.server
import socketserver
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
DOCS_DIR = REPO_ROOT / "docs"

# Runtime privacy & Strict-CSP invariant probe injected before page scripts:
# enforces zero browser UA/language reads and zero securitypolicyviolation events.
RUNTIME_AUDIT_INIT_JS = """
(() => {
  const rec = { uaCalls: 0, langCalls: 0, spv: [] };
  Object.defineProperty(window, "__portalAudit", { value: rec, enumerable: false });
  const navProto = Object.getPrototypeOf(navigator);
  const wrapNav = (prop, counterKey) => {
    const desc =
      Object.getOwnPropertyDescriptor(navProto, prop) ||
      Object.getOwnPropertyDescriptor(navigator, prop);
    if (!desc || !desc.get) return;
    Object.defineProperty(navigator, prop, {
      configurable: true,
      get() {
        rec[counterKey] += 1;
        return desc.get.call(navigator);
      },
    });
  };
  wrapNav("userAgent", "uaCalls");
  wrapNav("language", "langCalls");
  wrapNav("languages", "langCalls");
  window.addEventListener(
    "securitypolicyviolation",
    (ev) => {
      rec.spv.push({
        directive: ev.effectiveDirective || ev.violatedDirective || "",
        blockedURI: ev.blockedURI || "",
        sourceFile: ev.sourceFile || "",
        lineNumber: ev.lineNumber || 0,
      });
    },
    true,
  );
})();
"""


def assert_runtime_audit(page, label: str, errors: list[str], totals: dict[str, int]) -> None:
    audit = page.evaluate("window.__portalAudit || null")
    if not isinstance(audit, dict):
        errors.append(f"{label}: runtime privacy/CSP probe missing")
        return
    ua = int(audit.get("uaCalls", 0))
    lang = int(audit.get("langCalls", 0))
    spv = audit.get("spv") or []
    totals["ua_calls"] += ua
    totals["lang_calls"] += lang
    totals["spv_events"] += len(spv)
    totals["routes_audited"] += 1
    if ua != 0:
        errors.append(f"{label}: navigator.userAgent read {ua} time(s) (must be 0)")
    if lang != 0:
        errors.append(f"{label}: navigator.language(s) read {lang} time(s) (must be 0)")
    if spv:
        errors.append(f"{label}: {len(spv)} securitypolicyviolation event(s): {spv[:3]}")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


def start_server(root: Path) -> tuple[socketserver.TCPServer, int]:
    handler = functools.partial(QuietHandler, directory=str(root))
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, port


def run_e2e(screenshot_dir: Path | None) -> int:
    if screenshot_dir is not None:
        screenshot_dir.mkdir(parents=True, exist_ok=True)

    httpd, port = start_server(DOCS_DIR)
    base = f"http://127.0.0.1:{port}"
    errors: list[str] = []
    audit_totals = {"ua_calls": 0, "lang_calls": 0, "spv_events": 0, "routes_audited": 0}

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            try:
                ctx = browser.new_context(viewport={"width": 1280, "height": 860}, device_scale_factor=2)
                ctx.add_init_script(RUNTIME_AUDIT_INIT_JS)
                page = ctx.new_page()
                console_errs: list[str] = []
                bad_responses: list[str] = []

                page.on("pageerror", lambda err: console_errs.append(f"pageerror: {err}"))
                page.on(
                    "console",
                    lambda msg: console_errs.append(f"console.{msg.type}: {msg.text}")
                    if msg.type == "error"
                    else None,
                )
                page.on(
                    "response",
                    lambda resp: bad_responses.append(f"{resp.status} {resp.url}")
                    if resp.url.startswith(base) and resp.status >= 400
                    else None,
                )

                # 1. Hub Dark / EN default under strict CSP
                page.goto(f"{base}/", wait_until="networkidle")
                lang = page.evaluate("document.documentElement.lang")
                theme = page.evaluate("document.documentElement.dataset.theme")
                card_count = page.locator("[data-app-card]").count()
                if lang != "en" or theme != "dark" or card_count != 5:
                    errors.append(f"Hub default mismatch: lang={lang} theme={theme} cards={card_count}")

                if page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"):
                    errors.append("Hub desktop has horizontal overflow")

                if screenshot_dir:
                    page.screenshot(path=str(screenshot_dir / "01_hub_dark_en_1280.png"), full_page=True)

                # 2. Click KO toggle -> verify text, blog link, localStorage sync
                page.click('[data-set-lang="ko"]')
                page.wait_for_timeout(100)
                ko_title = page.locator(".hero-title").text_content() or ""
                blog_href = page.locator('[data-blog-link="true"]').first.get_attribute("href") or ""
                ls_ark = page.evaluate("localStorage.getItem('open_weight_ark_lang_v1')")
                ls_chr = page.evaluate("localStorage.getItem('arknill_chronicle_lang_v1')")
                ark_href = page.locator('[data-app-card="ark"]').get_attribute("href") or ""
                if "허브" not in ko_title or not blog_href.endswith("/ko/") or ls_ark != "ko" or ls_chr != "ko":
                    errors.append(f"KO toggle failed: title={ko_title!r} blog={blog_href!r} ls=({ls_ark},{ls_chr})")
                if "lang=ko" not in ark_href:
                    errors.append(f"Ark card missing ?lang=ko carry: {ark_href}")

                if screenshot_dir:
                    page.screenshot(path=str(screenshot_dir / "02_hub_dark_ko_1280.png"), full_page=True)

                # 3. Click Light theme toggle -> verify theme + localStorage
                page.click("#portal-theme-toggle")
                page.wait_for_timeout(100)
                t_now = page.evaluate("document.documentElement.dataset.theme")
                ls_t1 = page.evaluate("localStorage.getItem('open_weight_ark_theme_v1')")
                ls_t2 = page.evaluate("localStorage.getItem('arknill_chronicle_theme_v1')")
                if t_now != "light" or ls_t1 != "light" or ls_t2 != "light":
                    errors.append(f"Light toggle failed: theme={t_now} ls=({ls_t1},{ls_t2})")

                if screenshot_dir:
                    page.screenshot(path=str(screenshot_dir / "03_hub_light_ko_1280.png"), full_page=True)

                # 4. Reload persistence check (no query string -> reads localStorage)
                assert_runtime_audit(page, "hub(interactive)", errors, audit_totals)
                page.goto(f"{base}/", wait_until="networkidle")
                if page.evaluate("document.documentElement.lang") != "ko" or page.evaluate("document.documentElement.dataset.theme") != "light":
                    errors.append("Reload persistence from localStorage failed")
                assert_runtime_audit(page, "hub(reload)", errors, audit_totals)

                # 5. Click WeightDock card (native or maintenance notice) -> verify clean 200 render
                wd_hosted = page.locator('[data-app-card="weightdock"]').get_attribute("data-hosted")
                page.click('[data-app-card="weightdock"]')
                page.wait_for_load_state("networkidle")
                if "/weightdock/" not in page.url:
                    errors.append(f"WeightDock click did not navigate to /weightdock/: {page.url}")
                if "weightdock" not in page.title().lower():
                    errors.append(f"Unexpected WeightDock title: {page.title()!r}")
                assert_runtime_audit(page, "weightdock", errors, audit_totals)

                # 5b. Native Ark suite checks (/ark/, /atlas/, /xray/) when hosted natively on portal
                page.goto(f"{base}/?lang=en&theme=dark", wait_until="networkidle")
                ark_hosted = page.locator('[data-app-card="ark"]').get_attribute("data-hosted")
                atlas_hosted = page.locator('[data-app-card="atlas"]').get_attribute("data-hosted")
                xray_hosted = page.locator('[data-app-card="xray"]').get_attribute("data-hosted")
                native_checked: list[str] = [f"weightdock({wd_hosted})"]

                if ark_hosted == "portal":
                    # Hub -> /ark/ with ?lang=en&theme=dark
                    page.click('[data-app-card="ark"]')
                    page.wait_for_load_state("networkidle")
                    page.wait_for_selector("#root > *", timeout=10000)
                    if "/ark/" not in page.url:
                        errors.append(f"Ark click did not navigate to /ark/: {page.url}")
                    if page.evaluate("document.documentElement.lang") != "en":
                        errors.append(f"Ark failed to inherit lang=en: {page.evaluate('document.documentElement.lang')}")
                    if page.evaluate("document.documentElement.dataset.theme") != "dark":
                        errors.append(f"Ark failed to inherit theme=dark: {page.evaluate('document.documentElement.dataset.theme')}")
                    if page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"):
                        errors.append("Ark desktop has horizontal overflow")
                    assert_runtime_audit(page, "ark", errors, audit_totals)
                    if screenshot_dir:
                        page.screenshot(path=str(screenshot_dir / "06_ark_dark_en_1280.png"), full_page=False)
                    native_checked.append("ark(portal)")

                    # Verify portal bridge link back to / exists
                    portal_link_count = page.locator('a[href^="/?lang="]').count()
                    if portal_link_count < 1:
                        errors.append("Ark top chrome missing portal root bridge link (/?lang=...)")

                if atlas_hosted == "portal":
                    page.goto(f"{base}/atlas/?lang=en&theme=dark", wait_until="networkidle")
                    page.wait_for_selector("#root > *", timeout=10000)
                    if page.evaluate("document.documentElement.lang") != "en":
                        errors.append(f"Atlas lang mismatch: {page.evaluate('document.documentElement.lang')}")
                    if page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"):
                        errors.append("Atlas desktop has horizontal overflow")
                    assert_runtime_audit(page, "atlas", errors, audit_totals)
                    if screenshot_dir:
                        page.screenshot(path=str(screenshot_dir / "07_atlas_dark_en_1280.png"), full_page=False)

                    # Deep-link structure graph route under strict CSP (exercises zod schema validation)
                    page.goto(f"{base}/atlas/?lang=en&theme=dark#/graph/deepseek-v4-pro", wait_until="networkidle")
                    page.wait_for_selector("#root > *", timeout=10000)
                    page.wait_for_timeout(300)
                    if page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"):
                        errors.append("Atlas structure graph has horizontal overflow")
                    assert_runtime_audit(page, "atlas(#/graph/deepseek-v4-pro)", errors, audit_totals)
                    if screenshot_dir:
                        page.screenshot(path=str(screenshot_dir / "09_atlas_graph_dark_en_1280.png"), full_page=False)
                    native_checked.append("atlas(portal)")

                if xray_hosted == "portal":
                    page.goto(f"{base}/xray/?lang=ko&theme=light", wait_until="networkidle")
                    page.wait_for_selector("#root > *", timeout=10000)
                    if page.evaluate("document.documentElement.lang") != "ko":
                        errors.append(f"X-Ray lang mismatch: {page.evaluate('document.documentElement.lang')}")
                    if page.evaluate("document.documentElement.dataset.theme") != "light":
                        errors.append(f"X-Ray theme mismatch: {page.evaluate('document.documentElement.dataset.theme')}")
                    if page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"):
                        errors.append("X-Ray desktop has horizontal overflow")
                    assert_runtime_audit(page, "xray", errors, audit_totals)
                    if screenshot_dir:
                        page.screenshot(path=str(screenshot_dir / "08_xray_light_ko_1280.png"), full_page=False)
                    native_checked.append("xray(portal)")

                # 5c. Maintenance stub check for /timeline/ when in maintenance mode
                page.goto(f"{base}/", wait_until="networkidle")
                tl_hosted = page.locator('[data-app-card="timeline"]').get_attribute("data-hosted")
                if tl_hosted == "maintenance":
                    page.goto(f"{base}/timeline/", wait_until="networkidle")
                    if page.locator('meta[name="portal-stub"][content="maintenance"]').count() != 1:
                        errors.append("Timeline maintenance stub missing portal-stub meta")
                    assert_runtime_audit(page, "timeline(maintenance)", errors, audit_totals)
                    native_checked.append("timeline(maintenance)")

                # 6. Mobile 390px layout check (dark EN)
                mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
                mctx.add_init_script(RUNTIME_AUDIT_INIT_JS)
                mpage = mctx.new_page()
                mpage.on("pageerror", lambda err: console_errs.append(f"mobile pageerror: {err}"))
                mpage.on(
                    "console",
                    lambda msg: console_errs.append(f"mobile console.{msg.type}: {msg.text}")
                    if msg.type == "error"
                    else None,
                )
                mpage.on(
                    "response",
                    lambda resp: bad_responses.append(f"mobile {resp.status} {resp.url}")
                    if resp.url.startswith(base) and resp.status >= 400
                    else None,
                )
                mpage.goto(f"{base}/?lang=en&theme=dark", wait_until="networkidle")
                if mpage.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"):
                    errors.append("Hub mobile 390px has horizontal overflow")
                assert_runtime_audit(mpage, "mobile:hub", errors, audit_totals)
                if screenshot_dir:
                    mpage.screenshot(path=str(screenshot_dir / "05_hub_dark_en_mobile_390.png"), full_page=True)
                if ark_hosted == "portal":
                    for sub_path in ("/ark/?lang=en&theme=dark", "/atlas/?lang=en&theme=dark", "/xray/?lang=en&theme=dark"):
                        mpage.goto(f"{base}{sub_path}", wait_until="networkidle")
                        mpage.wait_for_selector("#root > *", timeout=10000)
                        if mpage.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"):
                            errors.append(f"Mobile 390px horizontal overflow on {sub_path}")
                        assert_runtime_audit(mpage, f"mobile:{sub_path}", errors, audit_totals)
                mctx.close()

                # 7. Static metadata endpoints HTTP 200 check
                endpoints = [
                    "/llms.txt",
                    "/robots.txt",
                    "/sitemap.xml",
                    "/CNAME",
                    "/favicon.svg",
                    "/favicon.ico",
                    "/portal/og-portal.png",
                    "/portal/boot.js",
                    "/portal/stub.css",
                    "/portal/stub-redirect.js",
                ]
                if ark_hosted == "portal":
                    endpoints.extend([
                        "/ark/llms.txt",
                        "/ark/boot.js",
                        "/ark/LICENSE.txt",
                        "/ark/og/og-ark.png",
                        "/ark/og/og-atlas.png",
                        "/ark/og/og-xray.png",
                        "/ark/data/manifest.json",
                        "/ark/data/arch-atlas.json",
                        "/ark/data/xray-index.json",
                        "/ark/data/llms-delta.json",
                        "/ark/data/llms-lookup.json",
                        "/ark/data/llms-catalog.jsonl",
                        "/ark/data/xray-summary.jsonl",
                        "/ark/data/structure-neighbors.v1.json",
                        "/ark/schemas/llms-db.schema.json",
                        "/ark/schemas/structure-neighbors.schema.json",
                    ])
                for ep in endpoints:
                    resp = ctx.request.get(f"{base}{ep}")
                    if resp.status != 200:
                        errors.append(f"Metadata endpoint failed: {ep} -> {resp.status}")
                if ark_hosted == "portal":
                    ark_llms_txt = ctx.request.get(f"{base}/ark/llms.txt").text()
                    if "https://arknill.com/ark/" not in ark_llms_txt:
                        errors.append("Ark llms.txt missing canonical https://arknill.com/ark/ URLs")
                    if "arknill.github.io/open-weight-model-ark-202612" in ark_llms_txt:
                        errors.append("Ark llms.txt still contains legacy GitHub Pages project URL")

                if console_errs:
                    errors.extend(console_errs)
                if bad_responses:
                    errors.extend(f"HTTP error: {b}" for b in bad_responses)

                ctx.close()
            finally:
                browser.close()
    finally:
        httpd.shutdown()
        httpd.server_close()

    if errors:
        print(f"E2E FAIL ({len(errors)} errors):", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1

    print(
        f"E2E PASS: strict-CSP hub(dark/light, EN/KO, reload, mobile 390px) + {', '.join(native_checked)} "
        f"+ {len(endpoints)} endpoints + runtime-audit({audit_totals['routes_audited']} routes: "
        f"UA_CALLS={audit_totals['ua_calls']}, LANG_CALLS={audit_totals['lang_calls']}, SPV={audit_totals['spv_events']}) "
        f"(0 console/CSP errors, 0 HTTP 4xx/5xx)"
    )
    return 0


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description="Playwright E2E verification for ArkNill Portal")
    ap.add_argument("--screenshot-dir", type=Path, default=None)
    args = ap.parse_args(argv)
    return run_e2e(args.screenshot_dir)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
