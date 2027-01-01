# ArkNill Portal (`arknill.com`)

Unified static GitHub Pages portal assembling ArkNill's open-weight AI engineering web apps under a single origin (`https://arknill.com`) with top-level paths, zero third-party CDNs, and 100% click-only controls.

## Topology

- **Portal Hub**: `https://arknill.com/` (`ArkNill/arknill-portal`)
- **Top-Level Web Apps (Same Origin · Shared `localStorage`)**:
  1. `https://arknill.com/ark/` — **Open-Weight Model Ark** (`ArkNill/open-weight-model-ark-202612`)
  2. `https://arknill.com/atlas/` — **Architecture Atlas** (`ArkNill/open-weight-model-ark-202612`)
  3. `https://arknill.com/xray/` — **Layer X-Ray** (`ArkNill/open-weight-model-ark-202612`)
  4. `https://arknill.com/timeline/` — **LLM Timeline & Wiki** (`ArkNill/llm-chronicle`)
  5. `https://arknill.com/weightdock/` — **WeightDock Preflight IDE** (`ArkNill/weightdock`)
- **Blog & Portfolio (Independent)**: `https://arknill.github.io/` (`ArkNill/arknill.github.io`)

## Architecture & Principles

- **Source Repos Stay Independent**: Each app develops and tests in its own repository. Only static build artifacts (`dist/`, `docs/`) are assembled read-only into `docs/` here.
- **Zero Root Collision**: When `open-weight-model-ark-202612` builds with `VITE_BASE_PATH="/ark/"`, shared `assets/`, `data/`, `fonts/`, `schemas/`, `og/`, and `llms.txt` stay scoped under `/ark/`, while `atlas/index.html` and `xray/index.html` hoist cleanly to `/atlas/` and `/xray/` with zero bundle duplication.
- **Pre-Launch Safe**: Apps not yet switched to portal base paths show live GitHub Pages links on the hub and get `noindex`, query/hash-preserving redirect stubs at their top-level paths so there are zero 404s.
- **Zero-3P & Click-Only Privacy**: No external fonts, CDN scripts, analytics, or automatic browser/OS/theme probing (`navigator.language`, `matchMedia`).

## Assembly & Validation

```bash
# Safe-hub assembly (Hub + live GitHub Pages bridges; maintenance stubs for apps under hardening)
python3 -I -B scripts/assemble_portal.py --mode safe-hub

# Pre-launch assembly (Hub + /weightdock/ live natively; other 4 apps bridged)
python3 -I -B scripts/assemble_portal.py --mode prelaunch

# Full 5-app assembly (once ark + chronicle + weightdock portal builds are ready)
python3 -I -B scripts/assemble_portal.py --mode full

# Run 5-gate pre-publish validation (structure, asset links, generic leak scan, zero-3P/probing, strict CSP)
python3 -I -B scripts/validate_portal.py
```

## License

[MIT + NO CLAUDE License (`MITNC-1.0`)](./LICENSE) · Contact: `nillwithk343@gmail.com`
