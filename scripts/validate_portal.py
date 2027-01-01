#!/usr/bin/env python3
"""5-Gate Pre-Publish Validator for ArkNill Portal (generic zero-leak patterns only)."""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DOCS_DIR = REPO_ROOT / "docs"
CONFIG_PATH = REPO_ROOT / "portal-config.json"

ALLOWED_ROOT_NAMES = {
    "index.html",
    "CNAME",
    ".nojekyll",
    "robots.txt",
    "sitemap.xml",
    "llms.txt",
    "favicon.svg",
    "favicon.ico",
    "LICENSE.txt",
    "portal",
    "ark",
    "atlas",
    "xray",
    "timeline",
    "weightdock",
}

REQUIRED_CRAWLER_BLOCKS = (
    "ClaudeBot",
    "Claude-Web",
    "Claude-User",
    "Claude-SearchBot",
    "anthropic-ai",
)

FORBIDDEN_DOCS_SUFFIXES = {".env", ".map", ".pem", ".key", ".bak", ".py"}

# Generic patterns only — never hardcode private hostnames, usernames, or client codenames in public code.
LEAK_PATTERNS = [
    (re.compile(r"(?<![A-Za-z0-9.:/])/home/[a-zA-Z0-9._-]+/"), "local_unix_home_path"),
    (re.compile(r"(?<![A-Za-z0-9.:/])/Users/[a-zA-Z0-9._-]+/"), "local_macos_home_path"),
    (re.compile(r"[A-Za-z]:[\\/]+Users[\\/]+[a-zA-Z0-9._-]+"), "local_win_home_path"),
    (re.compile(r"\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b"), "cgnat_vpn_ip"),
    (re.compile(r"\b(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b"), "rfc1918_private_ip"),
    (re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"), "aws_access_key"),
    (re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|github_pat_[A-Za-z0-9_]{20,}"), "github_token"),
    (re.compile(r"\bhf_[A-Za-z0-9]{20,}\b"), "hf_token"),
    (re.compile(r"\bsk-(?:proj-|ant-|live-)?[A-Za-z0-9_-]{20,}\b"), "api_secret_key"),
    (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"), "private_key_pem"),
    (re.compile(r"Co-Authored-By:", re.IGNORECASE), "co_authored_by"),
]

# Exact verified public citation URLs whose path slugs start with "sk-" (never a blanket domain allowlist).
EXACT_PUBLIC_SK_URLS = (
    "https://news.skhynix.com/en/sk-hynix-begins-volume-production-of-industry-first-hbm3e/",
    "https://news.skhynix.com/sk-hynix-completes-worlds-first-hbm4-development-and-readies-mass-production/",
)

THIRD_PARTY_AND_PROBING_PATTERNS = [
    (re.compile(r"fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|esm\.sh", re.IGNORECASE), "third_party_cdn"),
    (re.compile(r"googletagmanager\.com|google-analytics\.com|plausible\.io|clarity\.ms", re.IGNORECASE), "analytics_tracker"),
    (re.compile(r"navigator\.(?:languages?|userAgent)\b"), "browser_probe"),
    (re.compile(r"prefers-color-scheme"), "color_scheme_probe"),
    (re.compile(r"prefers-reduced-motion"), "reduced_motion_probe"),
    (re.compile(r"\bmatchMedia\s*\("), "matchmedia_probe"),
]

# Narrow, non-probing Gate 4 carveouts:
# 1) Pure CSS accessibility motion reduction rule (no JS/OS theme/fingerprint read).
CSS_REDUCED_MOTION_A11Y_RE = re.compile(r"@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)")
# 2) React 19 react-dom internal <link media> stylesheet check inside isolated react-vendor chunk (<=1 static hit).
ARK_REACT_VENDOR_RE = re.compile(r"^docs/ark/assets/react-vendor-[A-Za-z0-9_-]+\.js$")

SVG_UNSAFE_RE = re.compile(
    r"<script\b|<foreignObject\b|<(?:animate|set)\b|on[a-z]+\s*=|javascript\s*:|(?:xlink:)?href\s*=\s*[\"']https?://",
    re.IGNORECASE,
)
ATTR_REF_RE = re.compile(r"""(?:href|src)=["']([^"']+)["']""")
CSP_META_RE = re.compile(
    r"""<meta\b[^>]*http-equiv\s*=\s*["']Content-Security-Policy["'][^>]*content\s*=\s*(["'])(.*?)\1""",
    re.IGNORECASE,
)
TEXT_EXTS = {
    ".html", ".css", ".js", ".mjs", ".ts", ".tsx", ".jsx",
    ".json", ".jsonl", ".txt", ".xml", ".svg", ".md", ".py",
    ".yaml", ".yml", ".toml", ".sh", ".csv",
}
PENDING_CSP_APPS = {"weightdock"}


def load_optional_local_denylist() -> list[tuple[re.Pattern[str], str]]:
    """Optionally load gitignored local-denylist.txt or PORTAL_EXTRA_DENYLIST for private machine checks."""
    extras: list[tuple[re.Pattern[str], str]] = []
    deny_file = REPO_ROOT / "local-denylist.txt"
    raw_terms: list[str] = []
    if deny_file.is_file():
        raw_terms.extend(
            ln.strip() for ln in deny_file.read_text(encoding="utf-8").splitlines() if ln.strip() and not ln.strip().startswith("#")
        )
    env_terms = os.environ.get("PORTAL_EXTRA_DENYLIST", "").strip()
    if env_terms:
        raw_terms.extend(t.strip() for t in env_terms.split(",") if t.strip())
    for term in raw_terms:
        extras.append((re.compile(re.escape(term), re.IGNORECASE), "local_denylist"))
    return extras


def check_gate1_structure(errors: list[str]) -> None:
    if not DOCS_DIR.is_dir():
        errors.append("Gate1: docs/ directory missing (run assemble_portal.py first)")
        return

    actual_root = {p.name for p in DOCS_DIR.iterdir()}
    unexpected = sorted(actual_root - ALLOWED_ROOT_NAMES)
    if unexpected:
        errors.append(f"Gate1: unexpected root entries in docs/: {unexpected}")

    missing = sorted(ALLOWED_ROOT_NAMES - actual_root)
    if missing:
        errors.append(f"Gate1: missing required root entries in docs/: {missing}")

    cname = (DOCS_DIR / "CNAME").read_text(encoding="utf-8").strip()
    if cname != "arknill.com":
        errors.append(f"Gate1: CNAME expected 'arknill.com', got {cname!r}")

    robots = (DOCS_DIR / "robots.txt").read_text(encoding="utf-8")
    for bot in REQUIRED_CRAWLER_BLOCKS:
        if f"User-agent: {bot}" not in robots:
            errors.append(f"Gate1: robots.txt missing crawler block for {bot}")

    llms_bytes = (DOCS_DIR / "llms.txt").stat().st_size
    if llms_bytes > 2048:
        errors.append(f"Gate1: llms.txt exceeds 2048 B ({llms_bytes} B)")

    for app_id in ("ark", "atlas", "xray", "timeline", "weightdock"):
        if not (DOCS_DIR / app_id / "index.html").is_file():
            errors.append(f"Gate1: missing app entrypoint docs/{app_id}/index.html")

    # Symlink and forbidden artifact scan across entire docs/
    for p in DOCS_DIR.rglob("*"):
        if p.is_symlink():
            errors.append(f"Gate1: symlink forbidden inside docs/: {p.relative_to(DOCS_DIR)}")
        elif p.is_file() and (p.suffix.lower() in FORBIDDEN_DOCS_SUFFIXES or p.name.startswith(".env")):
            errors.append(f"Gate1: forbidden artifact inside docs/: {p.relative_to(DOCS_DIR)}")


def resolve_local_ref(html_file: Path, ref: str) -> Path | None:
    if not ref or ref.startswith(("#", "mailto:", "data:", "javascript:", "http://", "https://")):
        return None
    clean = ref.split("#", 1)[0].split("?", 1)[0]
    if not clean:
        return None
    if clean.startswith("/"):
        candidate = (DOCS_DIR / clean.lstrip("/")).resolve()
    else:
        candidate = (html_file.parent / clean).resolve()
    if candidate.is_dir():
        return (candidate / "index.html").resolve()
    return candidate


def check_gate2_assets_and_sitemap(errors: list[str]) -> None:
    docs_resolved = DOCS_DIR.resolve()
    for hf in sorted(DOCS_DIR.rglob("*.html")):
        text = hf.read_text(encoding="utf-8")
        for ref in ATTR_REF_RE.findall(text):
            low = ref.strip().lower()
            if low.startswith("javascript:") or low.startswith("vbscript:") or low.startswith("data:text/html"):
                errors.append(f"Gate2: unsafe URL scheme {ref!r} in {hf.relative_to(DOCS_DIR)}")
                continue
            resolved = resolve_local_ref(hf, ref)
            if resolved is None:
                continue
            if not resolved.is_relative_to(docs_resolved):
                errors.append(f"Gate2: ref {ref!r} in {hf.relative_to(DOCS_DIR)} escapes docs/")
                continue
            if not resolved.exists():
                errors.append(f"Gate2: broken local ref {ref!r} in {hf.relative_to(DOCS_DIR)}")

    sitemap_path = DOCS_DIR / "sitemap.xml"
    if sitemap_path.is_file():
        tree = ET.parse(sitemap_path)
        ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        for loc in tree.findall(".//s:loc", ns):
            url = (loc.text or "").strip()
            if not url.startswith("https://arknill.com/"):
                errors.append(f"Gate2: sitemap URL outside origin: {url}")
                continue
            sub = url.removeprefix("https://arknill.com/").strip("/")
            target_html = (DOCS_DIR / "index.html" if not sub else DOCS_DIR / sub / "index.html").resolve()
            if not target_html.is_relative_to(docs_resolved):
                errors.append(f"Gate2: sitemap target escapes docs/: {url}")
                continue
            if not target_html.is_file():
                errors.append(f"Gate2: sitemap target missing: {url}")
            elif 'name="portal-stub"' in target_html.read_text(encoding="utf-8"):
                errors.append(f"Gate2: sitemap includes noindex stub: {url}")


def check_gate4_file(rel: Path, text: str, errors: list[str]) -> None:
    suffix = rel.suffix.lower()
    rel_posix = rel.as_posix()
    for rx, tag in THIRD_PARTY_AND_PROBING_PATTERNS:
        target_text = text
        if tag == "reduced_motion_probe" and suffix == ".css":
            target_text = CSS_REDUCED_MOTION_A11Y_RE.sub("", target_text)
        matches = list(rx.finditer(target_text))
        if not matches:
            continue
        if tag == "matchmedia_probe" and ARK_REACT_VENDOR_RE.match(rel_posix) and len(matches) <= 1:
            continue
        errors.append(f"Gate4[{tag}]: prohibited pattern in {rel} (count={len(matches)})")
    if suffix == ".svg" and SVG_UNSAFE_RE.search(text):
        errors.append(f"Gate4[svg_unsafe]: unsafe SVG markup/external ref in {rel}")


def check_gate3_file(rel: Path, text: str, all_leak_patterns: list[tuple[re.Pattern[str], str]], errors: list[str]) -> None:
    for rx, tag in all_leak_patterns:
        target_text = text
        if tag == "api_secret_key":
            for safe_url in EXACT_PUBLIC_SK_URLS:
                if safe_url in target_text:
                    target_text = target_text.replace(safe_url, "")
        if rx.search(target_text):
            errors.append(f"Gate3[{tag}]: match in {rel}")


def check_gate3_and_gate4_hygiene(errors: list[str]) -> None:
    all_leak_patterns = LEAK_PATTERNS + load_optional_local_denylist()
    scan_roots = [DOCS_DIR, REPO_ROOT / "portal-src", REPO_ROOT / "scripts"]
    scan_files = [REPO_ROOT / "README.md", REPO_ROOT / "LICENSE", CONFIG_PATH]
    for root in scan_roots:
        if root.exists():
            scan_files.extend(
                p for p in root.rglob("*")
                if p.is_file() and (p.suffix.lower() in TEXT_EXTS or p.name in ("LICENSE", "CNAME"))
            )

    for path in sorted(set(scan_files)):
        if not path.is_file():
            continue
        rel = path.relative_to(REPO_ROOT)
        if rel.as_posix() == "scripts/validate_portal.py":
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        check_gate3_file(rel, text, all_leak_patterns, errors)

        if DOCS_DIR in path.parents and path.suffix.lower() in {".html", ".css", ".js", ".mjs", ".svg"}:
            check_gate4_file(rel, text, errors)


def check_csp_meta(html_text: str, label: str, errors: list[str], warnings: list[str], *, allow_pending: bool, strict_csp: bool) -> None:
    m = CSP_META_RE.search(html_text)
    if not m:
        msg = f"Gate5: {label} missing Content-Security-Policy meta tag"
        if allow_pending and not strict_csp:
            warnings.append(f"{msg} (pending upstream CSP patch; fails under --strict-csp)")
        else:
            errors.append(msg)
        return
    policy = m.group(2).lower()
    if "unsafe-eval" in policy:
        errors.append(f"Gate5: {label} CSP allows unsafe-eval")
    if "object-src 'none'" not in policy:
        errors.append(f"Gate5: {label} CSP missing object-src 'none'")


def check_gate5_stubs_csp_and_bases(errors: list[str], warnings: list[str], *, strict_csp: bool = False) -> None:
    hub_text = (DOCS_DIR / "index.html").read_text(encoding="utf-8")
    check_csp_meta(hub_text, "hub index.html", errors, warnings, allow_pending=False, strict_csp=True)

    for app_id in ("ark", "atlas", "xray", "timeline", "weightdock"):
        entry = DOCS_DIR / app_id / "index.html"
        if not entry.is_file():
            continue
        text = entry.read_text(encoding="utf-8")
        if f'data-app-card="{app_id}"' not in hub_text:
            errors.append(f"Gate5: hub index.html missing card for {app_id}")
        is_redirect = 'content="prelaunch-redirect"' in text
        is_maint = 'content="maintenance"' in text
        if is_redirect:
            if "noindex" not in text or 'src="../portal/stub-redirect.js"' not in text:
                errors.append(f"Gate5: redirect stub {app_id}/index.html failed strict stub contract")
            check_csp_meta(text, f"redirect stub {app_id}/index.html", errors, warnings, allow_pending=False, strict_csp=True)
        elif is_maint:
            if "noindex" not in text:
                errors.append(f"Gate5: maintenance stub {app_id}/index.html failed strict stub contract")
            check_csp_meta(text, f"maintenance stub {app_id}/index.html", errors, warnings, allow_pending=False, strict_csp=True)
        else:
            check_csp_meta(
                text,
                f"native app {app_id}/index.html",
                errors,
                warnings,
                allow_pending=(app_id in PENDING_CSP_APPS),
                strict_csp=strict_csp,
            )
            if "/open-weight-model-ark-202612/assets/" in text:
                errors.append(f"Gate5: {app_id}/index.html still references legacy ark repo base path")
            if "/llm-chronicle/assets/" in text:
                errors.append(f"Gate5: {app_id}/index.html still references legacy chronicle repo base path")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="5-Gate Pre-Publish Validator for ArkNill Portal")
    ap.add_argument("--strict-csp", action="store_true", help="Fail if any native app lacks a CSP meta tag (no pending waivers)")
    args = ap.parse_args(argv)

    errors: list[str] = []
    warnings: list[str] = []
    check_gate1_structure(errors)
    if DOCS_DIR.is_dir():
        check_gate2_assets_and_sitemap(errors)
        check_gate3_and_gate4_hygiene(errors)
        check_gate5_stubs_csp_and_bases(errors, warnings, strict_csp=args.strict_csp)

    for w in warnings:
        print(f"VALIDATE WARN: {w}", file=sys.stderr)

    if errors:
        print(f"VALIDATE FAIL ({len(errors)} findings):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    llms_bytes = (DOCS_DIR / "llms.txt").stat().st_size
    print(
        f"VALIDATE PASS (5/5 gates, 0 findings, {len(warnings)} warnings): domain={cfg['site']['domain']} "
        f"apps={len(cfg['apps'])} llms_txt={llms_bytes}B"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
