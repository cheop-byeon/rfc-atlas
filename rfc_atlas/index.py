"""Parse the RFC Editor index (rfc-index.xml) into plain records.

Only the declared tier comes from here: what the RFC Editor publishes as
metadata. Nothing is inferred.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path

NS = {"r": "https://www.rfc-editor.org/rfc-index"}
MONTHS = {
    m: i
    for i, m in enumerate(
        "January February March April May June July August September October November December".split(),
        start=1,
    )
}


@dataclass
class Index:
    rfcs: list[dict] = field(default_factory=list)
    series: list[dict] = field(default_factory=list)  # BCP / STD / FYI numbers
    edges: list[dict] = field(default_factory=list)  # {type, src, dst}


def _text(el: ET.Element | None, path: str) -> str | None:
    if el is None:
        return None
    found = el.find(path, NS)
    if found is None or found.text is None:
        return None
    return " ".join(found.text.split())


def _ids(el: ET.Element, path: str) -> list[str]:
    return [d.text.strip() for d in el.findall(f"{path}/r:doc-id", NS) if d.text]


def _num(doc_id: str) -> int:
    m = re.search(r"\d+", doc_id)
    return int(m.group()) if m else 0


def parse(path: str | Path) -> Index:
    root = ET.parse(path).getroot()
    idx = Index()
    edge_keys: set[tuple[str, str, str]] = set()

    def add_edge(kind: str, src: str, dst: str) -> None:
        key = (kind, src, dst)
        if key not in edge_keys:
            edge_keys.add(key)
            idx.edges.append({"type": kind, "src": src, "dst": dst})

    for kind in ("bcp", "std", "fyi"):
        for entry in root.findall(f"r:{kind}-entry", NS):
            sid = _text(entry, "r:doc-id")
            if not sid:
                continue
            idx.series.append({"id": sid, "kind": kind.upper(), "num": _num(sid), "title": _text(entry, "r:title")})
            for member in _ids(entry, "r:is-also"):
                if member.startswith("RFC"):
                    add_edge("PART_OF", member, sid)

    for entry in root.findall("r:rfc-entry", NS):
        rid = _text(entry, "r:doc-id")
        if not rid:
            continue
        abstract_el = entry.find("r:abstract", NS)
        abstract = (
            " ".join(" ".join("".join(p.itertext()).split()) for p in abstract_el.findall("r:p", NS))
            if abstract_el is not None
            else None
        )
        month = _text(entry, "r:date/r:month")
        idx.rfcs.append(
            {
                "id": rid,
                "num": _num(rid),
                "title": _text(entry, "r:title"),
                "year": int(_text(entry, "r:date/r:year") or 0),
                "month": MONTHS.get(month or "", 0),
                "status": _text(entry, "r:current-status"),
                "pub_status": _text(entry, "r:publication-status"),
                "stream": _text(entry, "r:stream"),
                "area": _text(entry, "r:area"),
                "wg": _text(entry, "r:wg_acronym"),
                "pages": int(_text(entry, "r:page-count") or 0),
                "abstract": abstract,
                "keywords": [k.text.strip() for k in entry.findall("r:keywords/r:kw", NS) if k.text],
                "authors": [n.text.strip() for n in entry.findall("r:author/r:name", NS) if n.text],
                "draft": _text(entry, "r:draft"),
                "has_errata": entry.find("r:errata-url", NS) is not None,
            }
        )
        # Both directions are published; take the union so a one-sided record is not lost.
        for dst in _ids(entry, "r:obsoletes"):
            add_edge("OBSOLETES", rid, dst)
        for src in _ids(entry, "r:obsoleted-by"):
            add_edge("OBSOLETES", src, rid)
        for dst in _ids(entry, "r:updates"):
            add_edge("UPDATES", rid, dst)
        for src in _ids(entry, "r:updated-by"):
            add_edge("UPDATES", src, rid)
        for sid in _ids(entry, "r:is-also"):
            if not sid.startswith("RFC"):
                add_edge("PART_OF", rid, sid)

    # Keep only edges whose ends exist (the index also cites pre-RFC documents such as NIC and IEN notes).
    known = {r["id"] for r in idx.rfcs} | {s["id"] for s in idx.series}
    idx.edges = [e for e in idx.edges if e["src"] in known and e["dst"] in known]
    return idx
