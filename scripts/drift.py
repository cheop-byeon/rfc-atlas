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
    p.add_argument("--store", default="data/rfc.rl")
    a = p.parse_args()

    report = scan(Atlas(a.store), a.path)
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
    s = report["summary"]
    print(f"{a.name}: {s['replaced']} of {s['cited']} cited RFCs replaced ({s['replaced_share']:.0%}); wrote {OUT / (a.key + '.json')}")


if __name__ == "__main__":
    main()
