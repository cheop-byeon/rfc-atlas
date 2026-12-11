"""Spec drift: which RFCs does a codebase cite, and which of those have been replaced?

Finds RFC mentions in source files ("RFC 2616", "rfc-6265", ".../rfc/rfc9110"),
then asks the graph about each one: is it current, what replaced it and by which
chain, and how many live RFCs update it. A replaced RFC in code is a pointer
worth checking, not necessarily a bug: old formats sometimes must still be read.
"""

from __future__ import annotations

import re
from collections import defaultdict
from pathlib import Path

# "RFC 2616", "RFC2616", "rfc-6265", "RFC #822", "RFC: 3986", and URLs such as ".../rfc/rfc9110".
MENTION = re.compile(r"(?<![A-Za-z0-9])rfc[\s#:_-]{0,2}0*(\d{1,5})(?![0-9A-Za-z])", re.IGNORECASE)
# Media type names such as "message/rfc822" or "text/rfc822-headers" name a format, not a citation.
MEDIA_TYPE = re.compile(r"(?:message|text|application)/[a-z0-9.+-]*$", re.IGNORECASE)

# Version control, build output, and third-party dependencies (not the project's own code).
SKIP_DIRS = {
    ".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv", "dist", "build",
    ".tox", ".mypy_cache", "site-packages", "vendor", "third_party", "third-party",
}
MAX_FILE_BYTES = 2_000_000


def mentions_in_text(text: str) -> list[tuple[int, int, str]]:
    """(rfc number, line number, line text) for every mention."""
    out = []
    for lineno, line in enumerate(text.splitlines(), start=1):
        seen = set()  # one mention per RFC per line ("rfc2616/rfc2616-sec10.html" is one)
        for m in MENTION.finditer(line):
            num = int(m.group(1))
            if num in seen or MEDIA_TYPE.search(line[: m.start()]):
                continue
            seen.add(num)
            out.append((num, lineno, line.strip()[:160]))
    return out


def find_mentions(
    root: str | Path, include_tests: bool = False, only: list[str] | None = None
) -> tuple[dict[str, list[dict]], int]:
    """Walk a folder (or only some of its subfolders); return {RFC id: [{path, line, text}]}
    with paths relative to the folder, and the number of files read."""
    root = Path(root)
    found: dict[str, list[dict]] = defaultdict(list)
    files = 0
    if root.is_file():
        paths = [root]
    elif only:
        paths = (p for sub in only for p in (root / sub).rglob("*"))
    else:
        paths = root.rglob("*")
    for p in paths:
        if not p.is_file() or any(part in SKIP_DIRS for part in p.parts):
            continue
        rel = p.relative_to(root) if root.is_dir() else Path(p.name)
        if not include_tests and any(part in ("test", "tests") or part.startswith("test_") for part in rel.parts):
            continue
        try:
            if p.stat().st_size > MAX_FILE_BYTES:
                continue
            raw = p.read_bytes()
        except OSError:
            continue
        if b"\0" in raw[:4096]:  # binary
            continue
        files += 1
        for num, line, text in mentions_in_text(raw.decode("utf-8", errors="ignore")):
            found[f"RFC{num}"].append({"path": str(rel), "line": line, "text": text})
    return dict(found), files


def assess(atlas, cited: dict[str, list[dict]]) -> dict:
    """Ask the graph about every cited RFC. Mentions of numbers that are not RFCs are reported separately."""
    rows = atlas._q(
        """
        UNWIND $ids AS id
        MATCH (d:RFC {id: id})
        OPTIONAL MATCH (d)-[r:EFFECTIVELY_REPLACED_BY]->(c:RFC)
        WITH d, collect(CASE WHEN c IS NULL THEN null ELSE {id: c.id, title: c.title, year: c.year, via: r.via} END) AS repl
        OPTIONAL MATCH (d)-[u:IN_EFFECT_WITH]->(:RFC) WHERE u.hops = 1
        WITH d, repl, count(u) AS live_updates
        // A replaced RFC can also have been *updated* by a live RFC that is what people read today
        // (RFC 1738 URLs: obsoleted scheme by scheme, but updated by RFC 3986).
        OPTIONAL MATCH (d)<-[:UPDATES]-(w:RFC) WHERE d.obsolete AND NOT w.obsolete
        WITH d, repl, live_updates, w, CASE WHEN w IS NULL THEN 0 ELSE size([(w)<-[:DEPENDS_ON]-(x) | x]) END AS used
        ORDER BY used DESC
        WITH d, repl, live_updates, collect(w.id) AS changed_by
        RETURN d.id AS id, d.num AS num, d.title AS title, d.year AS year, d.status AS status,
               d.obsolete AS obsolete, [x IN repl WHERE x IS NOT NULL] AS replaced_by, live_updates, changed_by
        ORDER BY d.num
        """,
        ids=sorted(cited),
    )
    known = {r["id"] for r in rows}
    rfcs = []
    for r in rows:
        r["mentions"] = cited[r["id"]]
        r["files"] = len({m["path"] for m in r["mentions"]})
        r["verdict"] = "replaced" if r["obsolete"] else ("current, with updates" if r["live_updates"] else "current")
        rfcs.append(r)
    rfcs.sort(key=lambda r: (not r["obsolete"], -r["files"], r["num"]))
    replaced = [r for r in rfcs if r["obsolete"]]
    return {
        "summary": {
            "cited": len(rfcs),
            "replaced": len(replaced),
            "current_with_updates": sum(1 for r in rfcs if r["verdict"] == "current, with updates"),
            "current": sum(1 for r in rfcs if r["verdict"] == "current"),
            "files_citing": len({m["path"] for r in rfcs for m in r["mentions"]}),
            "replaced_share": round(len(replaced) / len(rfcs), 3) if rfcs else 0,
        },
        "rfcs": rfcs,
        "not_rfcs": sorted(set(cited) - known, key=lambda x: int(x[3:])),
    }


def scan(atlas, root: str | Path, include_tests: bool = False, only: list[str] | None = None) -> dict:
    cited, files = find_mentions(root, include_tests, only)
    report = assess(atlas, cited)
    report["summary"]["files_read"] = files
    return report
