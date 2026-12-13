"""Export everything the map and lineage views need, precomputed, for hosts
that embed them without Relate's WebAssembly build (for example Prism).

The website derives these relationships in the visitor's tab; an embedding
host instead gets them from the built graph in one file, so it needs no
9.5 MB WASM download and no start-up time. Relationships are stored as
pairs of row indices into `rfcs` to keep the file small.
"""

from __future__ import annotations

import gzip
import json
import subprocess
from datetime import date
from pathlib import Path

import relate

from .export import RFC_FIELDS

FORMAT_VERSION = 1


def _git_revision() -> str | None:
    try:
        out = subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, check=True)
    except (OSError, subprocess.CalledProcessError):
        return None
    return out.stdout.strip() or None


def export_embed(
    store: str | Path = "data/rfc.rl",
    layout: str | Path = "web/public/data/layout.json",
    out_dir: str | Path = "web/dist-embed",
    log=print,
) -> Path:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    db = relate.connect(str(store), read_only=True)
    q = lambda s: db.execute(s).fetchall()  # noqa: E731

    columns = ", ".join(f"d.{f} AS {f}" for f in RFC_FIELDS)
    rfcs = [[r[f] for f in RFC_FIELDS] for r in q(f"MATCH (d:RFC) RETURN {columns} ORDER BY d.num")]
    index = {row[0]: i for i, row in enumerate(rfcs)}

    positions = json.loads(Path(layout).read_text())
    pos = {rid: (x, y) for rid, x, y in zip(positions["ids"], positions["x"], positions["y"])}
    xs = [pos.get(r[0], (None, None))[0] for r in rfcs]
    ys = [pos.get(r[0], (None, None))[1] for r in rfcs]

    def pairs(stmt: str) -> list[list[int]]:
        return [[index[r["a"]], index[r["b"]]] for r in q(stmt) if r["a"] in index and r["b"] in index]

    replaced_by = [
        [index[r["a"]], index[r["b"]], [index[v] for v in r["via"] if v in index]]
        for r in q("MATCH (a:RFC)-[r:EFFECTIVELY_REPLACED_BY]->(b:RFC) RETURN a.id AS a, b.id AS b, r.via AS via")
        if r["a"] in index and r["b"] in index
    ]
    data = {
        "format": FORMAT_VERSION,
        "built": date.today().isoformat(),
        "source": {"project": "rfc-atlas", "revision": _git_revision()},
        "fields": RFC_FIELDS,
        "rfcs": rfcs,
        "x": xs,
        "y": ys,
        "obsoletes": pairs("MATCH (a:RFC)-[:OBSOLETES]->(b:RFC) RETURN a.id AS a, b.id AS b"),
        "updates": pairs("MATCH (a:RFC)-[:UPDATES]->(b:RFC) RETURN a.id AS a, b.id AS b"),
        "depends_on": pairs("MATCH (a:RFC)-[:DEPENDS_ON]->(b:RFC) RETURN a.id AS a, b.id AS b"),
        "read_with": pairs("MATCH (a:RFC)-[r:IN_EFFECT_WITH]->(b:RFC) WHERE r.hops = 1 RETURN a.id AS a, b.id AS b"),
        "cites_obsolete": pairs("MATCH (a:RFC)-[:CITES_OBSOLETE]->(b:RFC) RETURN a.id AS a, b.id AS b"),
        "replaced_by": replaced_by,
    }
    raw = json.dumps(data, separators=(",", ":")).encode()
    target = out / "atlas-data.json.gz"
    target.write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))
    edge_count = sum(len(data[k]) for k in ("obsoletes", "updates", "depends_on", "read_with", "cites_obsolete", "replaced_by"))
    log(f"exported {len(rfcs)} RFCs, {edge_count} relationships to {target} ({len(raw) // 1024} KB, {target.stat().st_size // 1024} KB gzipped)")
    return target
