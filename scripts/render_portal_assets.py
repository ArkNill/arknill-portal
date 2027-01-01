#!/usr/bin/env python3
"""Render deterministic OG PNG (1200x630) and multi-size favicon.ico for ArkNill Portal."""

from __future__ import annotations

import base64
import struct
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
PORTAL_SRC = REPO_ROOT / "portal-src"
EMBLEMS_DIR = PORTAL_SRC / "portal" / "emblems"


def svg_data_uri(path: Path) -> str:
    raw = path.read_bytes()
    b64 = base64.b64encode(raw).decode("ascii")
    return f"data:image/svg+xml;base64,{b64}"


def build_og_html() -> str:
    emblems = [
        ("Model Ark", "/ark/", "#38bdf8", svg_data_uri(EMBLEMS_DIR / "emblem-ark.svg")),
        ("Atlas", "/atlas/", "#34d399", svg_data_uri(EMBLEMS_DIR / "emblem-atlas.svg")),
        ("X-Ray", "/xray/", "#f59e0b", svg_data_uri(EMBLEMS_DIR / "emblem-xray.svg")),
        ("Timeline", "/timeline/", "#a78bfa", svg_data_uri(EMBLEMS_DIR / "emblem-timeline.svg")),
        ("WeightDock", "/weightdock/", "#818cf8", svg_data_uri(EMBLEMS_DIR / "emblem-weightdock.svg")),
    ]
    fav_uri = svg_data_uri(PORTAL_SRC / "favicon.svg")

    tile_html = []
    for idx, (label, path_str, accent, uri) in enumerate(emblems):
        span_cls = "tile wide" if idx >= 3 else "tile"
        tile_html.append(
            f"""
            <div class="{span_cls}" style="--accent:{accent}">
              <img src="{uri}" alt="{label}" />
              <div class="tile-meta">
                <span class="tile-name">{label}</span>
                <span class="tile-path">{path_str}</span>
              </div>
            </div>
            """
        )

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0;
    width: 1200px;
    height: 630px;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: #080d19;
    color: #f1f5f9;
  }}
  .canvas {{
    position: relative;
    width: 1200px;
    height: 630px;
    padding: 52px 62px 46px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background-color: #080d19;
    background-image:
      linear-gradient(180deg, #38bdf8 0px, #38bdf8 5px, transparent 5px),
      radial-gradient(ellipse 68% 72% at 78% 45%, rgba(56, 189, 248, 0.16), transparent 68%),
      radial-gradient(ellipse 52% 60% at 22% 20%, rgba(129, 140, 248, 0.12), transparent 68%),
      radial-gradient(rgba(148, 163, 184, 0.14) 1px, transparent 1px);
    background-size: 100% 100%, 100% 100%, 100% 100%, 24px 24px;
  }}
  .main {{
    display: grid;
    grid-template-columns: 1.04fr 0.96fr;
    gap: 44px;
    align-items: center;
    margin-top: 8px;
  }}
  .eyebrow {{
    display: inline-flex;
    align-items: center;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: #7dd3fc;
    background: rgba(56, 189, 248, 0.10);
    border: 1px solid rgba(56, 189, 248, 0.35);
    padding: 7px 16px;
    border-radius: 999px;
    margin-bottom: 24px;
  }}
  h1 {{
    margin: 0 0 18px;
    font-size: 56px;
    font-weight: 800;
    line-height: 1.06;
    letter-spacing: -0.035em;
    color: #f8fafc;
  }}
  .sub {{
    margin: 0 0 30px;
    font-size: 21px;
    line-height: 1.48;
    color: #94a3b8;
    max-width: 500px;
  }}
  .stats {{
    display: flex;
    gap: 28px;
    align-items: center;
  }}
  .stat {{
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-right: 26px;
    border-right: 1px solid rgba(148, 163, 184, 0.22);
  }}
  .stat:last-child {{
    border-right: none;
    padding-right: 0;
  }}
  .stat-val {{
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 26px;
    font-weight: 800;
    color: #f8fafc;
    letter-spacing: -0.02em;
  }}
  .stat-lbl {{
    font-size: 13px;
    color: #64748b;
    font-weight: 600;
  }}
  .tile-grid {{
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 14px;
  }}
  .tile {{
    grid-column: span 2;
    background: rgba(16, 25, 44, 0.88);
    border: 1px solid rgba(148, 163, 184, 0.20);
    border-top: 2px solid var(--accent);
    border-radius: 18px;
    padding: 16px 14px 14px;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 10px;
    box-shadow: 0 14px 30px -10px rgba(2, 6, 23, 0.72);
  }}
  .tile.wide {{
    grid-column: span 3;
    flex-direction: row;
    text-align: left;
    padding: 16px 18px;
    gap: 14px;
  }}
  .tile img {{
    width: 82px;
    height: 82px;
    display: block;
    flex-shrink: 0;
  }}
  .tile.wide img {{
    width: 78px;
    height: 78px;
  }}
  .tile-meta {{
    display: flex;
    flex-direction: column;
    gap: 4px;
  }}
  .tile-name {{
    font-size: 16px;
    font-weight: 700;
    color: #f1f5f9;
    letter-spacing: -0.01em;
  }}
  .tile-path {{
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    color: var(--accent);
    font-weight: 600;
  }}
  .foot {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 16px;
    border-top: 1px solid rgba(148, 163, 184, 0.14);
  }}
  .foot-brand {{
    display: flex;
    align-items: center;
    gap: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 20px;
    font-weight: 700;
    color: #e2e8f0;
  }}
  .foot-brand img {{
    width: 28px;
    height: 28px;
    border-radius: 6px;
  }}
  .foot-note {{
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 15px;
    color: #64748b;
  }}
</style>
</head>
<body>
  <div class="canvas">
    <div class="main">
      <div>
        <div class="eyebrow">ARKNILL.COM · OPEN-WEIGHT AI LAB</div>
        <h1>Open-Weight AI<br />Engineering Hub</h1>
        <p class="sub">Local-first web tools for hardware matching, architecture anatomy, safetensors dissection, LLM history &amp; weight preflight.</p>
        <div class="stats">
          <div class="stat"><span class="stat-val">5 Apps</span><span class="stat-lbl">Single Origin</span></div>
          <div class="stat"><span class="stat-val">464 Models</span><span class="stat-lbl">103 Dissected</span></div>
          <div class="stat"><span class="stat-val">662 Events</span><span class="stat-lbl">1943–2026</span></div>
        </div>
      </div>
      <div class="tile-grid">
        {"".join(tile_html)}
      </div>
    </div>
    <div class="foot">
      <div class="foot-brand"><img src="{fav_uri}" alt="ArkNill" /> arknill.com</div>
      <div class="foot-note">Zero Tracking · Zero 3P CDN · 100% Click-Only</div>
    </div>
  </div>
</body>
</html>
"""


def png_to_ico(png_32: bytes, png_64: bytes) -> bytes:
    """Wrap PNG icons into a standards-compliant ICO container (modern PNG-in-ICO)."""
    images = [(32, 32, png_32), (64, 64, png_64)]
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = []
    payloads = []
    for width, height, data in images:
        entries.append(
            struct.pack(
                "<BBBBHHII",
                width if width < 256 else 0,
                height if height < 256 else 0,
                0,
                0,
                1,
                32,
                len(data),
                offset,
            )
        )
        offset += len(data)
        payloads.append(data)
    return header + b"".join(entries) + b"".join(payloads)


def main() -> None:
    og_path = PORTAL_SRC / "portal" / "og-portal.png"
    ico_path = PORTAL_SRC / "favicon.ico"
    fav_uri = svg_data_uri(PORTAL_SRC / "favicon.svg")

    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            # 1. OG PNG (1200x630)
            page = browser.new_page(viewport={"width": 1200, "height": 630}, device_scale_factor=1)
            page.set_content(build_og_html(), wait_until="load")
            page.screenshot(path=str(og_path), type="png")
            page.close()

            # 2. Favicon 32x32 and 64x64 PNG -> ICO
            pngs = {}
            for size in (32, 64):
                fpage = browser.new_page(viewport={"width": size, "height": size}, device_scale_factor=1)
                fpage.set_content(
                    f'<!doctype html><html><body style="margin:0;background:transparent;"><img src="{fav_uri}" width="{size}" height="{size}" style="display:block;"/></body></html>',
                    wait_until="load",
                )
                pngs[size] = fpage.screenshot(type="png", omit_background=True)
                fpage.close()
            ico_path.write_bytes(png_to_ico(pngs[32], pngs[64]))
        finally:
            browser.close()

    print(f"RENDER OK: {og_path.name} ({og_path.stat().st_size} B), {ico_path.name} ({ico_path.stat().st_size} B)")


if __name__ == "__main__":
    main()
