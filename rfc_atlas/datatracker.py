"""Fetch references and downref approvals from the IETF datatracker API.

Results are cached as JSON Lines in data/datatracker/, one file per
relationship, so a rebuild never hits the API again unless --refresh is given.
"""

from __future__ import annotations

import json
import re
import time
import urllib.request
from pathlib import Path

API = "https://datatracker.ietf.org"
USER_AGENT = "rfc-atlas/0.1 (graph of RFC relationships)"
PAGE = 1000
PAUSE = 0.5  # seconds between requests, to be polite

# relationship slug -> query filter. References are taken from RFC documents;
# downref approvals come from drafts and are mapped to their RFC later.
RELATIONSHIPS = {
    "refnorm": "&source__type=rfc",
    "refinfo": "&source__type=rfc",
    "downref-approval": "",
}


def _get(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.load(resp)
        except Exception:  # network hiccup or 5xx: back off and retry
            if attempt == 3:
                raise
            time.sleep(2 ** attempt * 2)
    raise AssertionError("unreachable")


def _doc_name(uri: str) -> str:
    # "/api/v1/doc/document/rfc8446/" -> "rfc8446"
    return uri.rstrip("/").rsplit("/", 1)[-1]


def fetch(slug: str, out_dir: Path, refresh: bool = False, log=print) -> Path:
    out = out_dir / f"{slug}.jsonl"
    if out.exists() and not refresh:
        return out
    out_dir.mkdir(parents=True, exist_ok=True)
    # order_by=id is required: without it the database returns pages in an unstable
    # order and offset paging silently skips and repeats rows.
    url = f"{API}/api/v1/doc/relateddocument/?format=json&limit={PAGE}&order_by=id&relationship={slug}{RELATIONSHIPS[slug]}"
    tmp = out.with_suffix(".part")
    n = 0
    seen: set[int] = set()
    with tmp.open("w") as f:
        while url:
            page = _get(url)
            for o in page["objects"]:
                if o["id"] in seen:
                    continue
                seen.add(o["id"])
                f.write(json.dumps({"id": o["id"], "src": _doc_name(o["source"]), "dst": _doc_name(o["target"])}) + "\n")
                n += 1
            total = page["meta"]["total_count"]
            log(f"  {slug}: {n}/{total}", end="\r")
            nxt = page["meta"]["next"]
            url = f"{API}{nxt}" if nxt else None
            if url:
                time.sleep(PAUSE)
    tmp.rename(out)
    log(f"  {slug}: {n} rows saved to {out}")
    return out


def fetch_all(out_dir: str | Path = "data/datatracker", refresh: bool = False, log=print) -> None:
    for slug in RELATIONSHIPS:
        fetch(slug, Path(out_dir), refresh, log)


_RFC = re.compile(r"^rfc(\d+)$")
_SERIES = re.compile(r"^(bcp|std|fyi)(\d+)$")


def node_id(name: str) -> tuple[str, str] | None:
    """Map a datatracker document name to (label, id) in the graph, or None for drafts and others."""
    if m := _RFC.match(name):
        return "RFC", f"RFC{int(m.group(1))}"
    if m := _SERIES.match(name):
        return "Series", f"{m.group(1).upper()}{int(m.group(2))}"
    return None


def load(path: str | Path) -> list[dict]:
    p = Path(path)
    if not p.exists():
        return []
    return [json.loads(line) for line in p.open()]
