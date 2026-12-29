#!/usr/bin/env python3
import json, re, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
PUB = ROOT / "public"
ROUTES = ["index.html", "help/index.html", "schedule/index.html", "dashboard/index.html", "dashboard/settings/index.html", "dashboard/standings/index.html", "dashboard/track-map/index.html", "dashboard/weather/index.html", "dashboard/driver/index.html"]
def main():
    issues = []
    for r in ROUTES:
        p = PUB / r
        if not p.exists(): issues.append(f"missing route {r}")
        elif p.stat().st_size < 200: issues.append(f"suspiciously small page {r}")
    home = (PUB / "index.html").read_text(errors="replace")
    help_p = (PUB / "help/index.html").read_text(errors="replace")
    if "Real-time Formula 1" not in home: issues.append("home static content missing")
    if "Help Page" not in help_p or "Delay Control" not in help_p: issues.append("help static content missing")
    app_page = (PUB / "dashboard/index.html").read_text(errors="replace")
    for needle in ["assets/app.js", "assets/app.css", "F1DASH_CONFIG"]:
        if needle not in app_page: issues.append(f"dashboard shell missing {needle}")
    for a in ["assets/app.js", "assets/app.css", "manifest.json", "favicon.png", "sounds/chime.mp3", "tires/soft.svg"]:
        if not (PUB / a).exists(): issues.append(f"missing asset {a}")
    for f in ["server.mjs", "public/assets/app.js", "public/assets/app.css", "fixtures/session.json", "fixtures/schedule.json", "fixtures/drivers.json", "fixtures/map.json", "LICENSE"]:
        if not (ROOT / f).exists(): issues.append(f"missing file {f}")
    js = (PUB / "assets/app.js").read_text(errors="replace")
    checks = {k: (k in js) for k in ["NO CONNECTION", "NO SESSION", "LIVE TIMING DATA", "RACE CONTROL MESSAGES", "TEAM RADIO", "TRACK LIMITS", "Championship"]}
    for k, ok in checks.items():
        if not ok: issues.append(f"bundle missing feature {k}")
    rep = {"ok": not issues, "issues": issues, "routes": len(ROUTES), "checks": checks, "output_bytes": sum(p.stat().st_size for p in PUB.rglob("*") if p.is_file()), "bundle_bytes": len(js)}
    (ROOT / "verification" / "report.json").write_text(json.dumps(rep, indent=2) + "\n")
    print(json.dumps(rep, indent=2))
    if issues: sys.exit(1)
if __name__ == "__main__": main()
