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

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            try:
                ctx = browser.new_context(viewport={"width": 1280, "height": 860}, device_scale_factor=2)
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
                page.goto(f"{base}/", wait_until="networkidle")
                if page.evaluate("document.documentElement.lang") != "ko" or page.evaluate("document.documentElement.dataset.theme") != "light":
                    errors.append("Reload persistence from localStorage failed")

                # 5. Click WeightDock card (native or maintenance notice) -> verify clean 200 render
                wd_hosted = page.locator('[data-app-card="weightdock"]').get_attribute("data-hosted")
                page.click('[data-app-card="weightdock"]')
                page.wait_for_load_state("networkidle")
                if "/weightdock/" not in page.url:
                    errors.append(f"WeightDock click did not navigate to /weightdock/: {page.url}")
                if "weightdock" not in page.title().lower():
                    errors.append(f"Unexpected WeightDock title: {page.title()!r}")

                # 6. Mobile 390px layout check (dark EN)
                mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
                mpage = mctx.new_page()
                mpage.goto(f"{base}/?lang=en&theme=dark", wait_until="networkidle")
                if mpage.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"):
                    errors.append("Hub mobile 390px has horizontal overflow")
                if screenshot_dir:
                    mpage.screenshot(path=str(screenshot_dir / "05_hub_dark_en_mobile_390.png"), full_page=True)
                mctx.close()

                # 7. Static metadata endpoints HTTP 200 check
                for ep in ("/llms.txt", "/robots.txt", "/sitemap.xml", "/CNAME", "/favicon.svg", "/favicon.ico", "/portal/og-portal.png", "/portal/boot.js", "/portal/stub.css", "/portal/stub-redirect.js"):
                    resp = ctx.request.get(f"{base}{ep}")
                    if resp.status != 200:
                        errors.append(f"Metadata endpoint failed: {ep} -> {resp.status}")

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

    print(f"E2E PASS: strict-CSP hub(dark/light, EN/KO, reload, mobile 390px) + /weightdock/({wd_hosted}) + 10 endpoints (0 console/CSP errors, 0 HTTP 4xx/5xx)")
    return 0


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description="Playwright E2E verification for ArkNill Portal")
    ap.add_argument("--screenshot-dir", type=Path, default=None)
    args = ap.parse_args(argv)
    return run_e2e(args.screenshot_dir)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
