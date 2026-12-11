"""Publish a spec drift finding for the web page "Spec drift in the wild".

Scans a local copy of a public project and writes web/public/drift/<key>.json plus an
entry in web/public/drift/index.json. Each finding records exactly which source was
scanned, so every mention can link to its line in the public repository.

Usage:
  python scripts/drift.py KEY "NAME" PATH --version V --source-url "https://.../{path}#L{line}" [--about TEXT]
Example (CPython's standard library, from an installed Python 3.14.10):
  python scripts/drift.py python "Python 3.14 standard library" /opt/miniconda3/lib/python3.14 \\
      --version 3.14.10 --source-url "https://github.com/python/cpython/blob/v3.14.10/Lib/{path}#L{line}"
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
from pathlib import Path

from rfc_atlas.queries import Atlas
from rfc_atlas.scan import scan

OUT = Path(__file__).resolve().parents[1] / "web" / "public" / "drift"
KEEP_MENTIONS = 8


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("key")
    p.add_argument("name")
    p.add_argument("path")
    p.add_argument("--version", required=True)
    p.add_argument("--source-url", required=True, help="template with {path} and {line}")
    p.add_argument("--about", default="")
    p.add_argument("--only", default="", help="comma-separated subfolders to scan (paths stay relative to PATH)")
    p.add_argument("--store", default="data/rfc.rl")
    a = p.parse_args()

    only = [x.strip() for x in a.only.split(",") if x.strip()] or None
    report = scan(Atlas(a.store), a.path, only=only)
    for r in report["rfcs"]:
        r["mention_count"] = len(r["mentions"])
        r["mentions"] = r["mentions"][:KEEP_MENTIONS]
    finding = {
        "key": a.key,
        "name": a.name,
        "version": a.version,
        "about": a.about,
        "source_url": a.source_url,
        "scanned": dt.date.today().isoformat(),
        "folders": only or ["(all)"],
        "note": "Test folders and third-party code are skipped. A replaced RFC in code is a pointer worth checking, not necessarily a bug.",
        **report,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{a.key}.json").write_text(json.dumps(finding, separators=(",", ":")))

    index_path = OUT / "index.json"
    index = json.loads(index_path.read_text()) if index_path.exists() else []
    index = [x for x in index if x["key"] != a.key]
    index.append({k: finding[k] for k in ("key", "name", "version", "about", "scanned", "summary")})
    index.sort(key=lambda x: -x["summary"]["replaced_share"])
    index_path.write_text(json.dumps(index, indent=1))
    write_shared()
    s = report["summary"]
    print(f"{a.name}: {s['replaced']} of {s['cited']} cited RFCs replaced ({s['replaced_share']:.0%}); wrote {OUT / (a.key + '.json')}")


def write_shared() -> None:
    """Replaced RFCs that appear in more than one finding: the drift that keeps recurring."""
    findings = [json.loads(p.read_text()) for p in sorted(OUT.glob("*.json")) if p.name not in ("index.json", "shared.json")]
    seen: dict[str, dict] = {}
    for f in findings:
        for r in f["rfcs"]:
            if not r["obsolete"]:
                continue
            e = seen.setdefault(
                r["id"],
                {"id": r["id"], "num": r["num"], "title": r["title"], "year": r["year"],
                 "replaced_by": [c["id"] for c in r["replaced_by"]], "changed_by": r.get("changed_by", []), "projects": []},
            )
            e["projects"].append({"key": f["key"], "name": f["name"], "files": r["files"]})
    shared = [e for e in seen.values() if len(e["projects"]) > 1]
    shared.sort(key=lambda e: (-len(e["projects"]), -sum(p["files"] for p in e["projects"]), e["num"]))
    (OUT / "shared.json").write_text(json.dumps({"projects": len(findings), "rfcs": shared}, indent=1))


if __name__ == "__main__":
    main()
