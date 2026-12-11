"""Export the declared tier and the derivation rules for the browser.

The browser loads graph.json into Relate's WebAssembly build and then runs
rules.json, the same Cypher the Python build runs, so the derived tier is
computed by Relate in the visitor's tab rather than shipped precomputed.
"""

from __future__ import annotations

import json
from pathlib import Path

import relate

from .build import DERIVED, SCHEMA

BROWSER_SKIP = {"PUBLISHED_WITH"}
RFC_FIELDS = ["id", "num", "title", "year", "month", "status", "pub_status", "stream", "area", "wg", "has_errata"]
EDGES = {
    # type: (source label, target label)
    "OBSOLETES": ("RFC", "RFC"),
    "UPDATES": ("RFC", "RFC"),
    "PART_OF": ("RFC", "Series"),
    "REFERENCES_NORMATIVE": ("RFC", None),  # target RFC or Series
    "DOWNREF_APPROVED": ("RFC", "RFC"),
}


def export(store: str | Path = "data/rfc.rl", out_dir: str | Path = "web/public/data", log=print) -> None:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    db = relate.connect(str(store), read_only=True)
    q = lambda s: db.execute(s).fetchall()  # noqa: E731

    rfcs = [[r[f] for f in RFC_FIELDS] for r in q(f"MATCH (d:RFC) RETURN {', '.join(f'd.{f} AS {f}' for f in RFC_FIELDS)} ORDER BY d.num")]
    series = [[r["id"], r["kind"], r["num"]] for r in q("MATCH (s:Series) RETURN s.id AS id, s.kind AS kind, s.num AS num ORDER BY s.id")]
    edges = {}
    for kind, (_src, dst) in EDGES.items():
        if dst is None:
            rows = q(f"MATCH (a:RFC)-[:{kind}]->(b) RETURN a.id AS s, b.id AS t, labels(b)[0] = 'Series' AS ser")
            edges[kind] = [[r["s"], r["t"], 1 if r["ser"] else 0] for r in rows]
        else:
            edges[kind] = [[r["s"], r["t"]] for r in q(f"MATCH (a:{_src})-[:{kind}]->(b:{dst}) RETURN a.id AS s, b.id AS t")]

    graph = {"fields": RFC_FIELDS, "rfcs": rfcs, "series": series, "edges": edges}
    (out / "graph.json").write_text(json.dumps(graph, separators=(",", ":")))
    rules = {
        "schema": SCHEMA,
        # PUBLISHED_WITH needs informative references, which are not exported (they would
        # double the download), so the browser leaves that rule out rather than undercount.
        "derived": [
            {"name": n, "meaning": m, "cypher": " ".join(c.split())} for n, m, c in DERIVED if n not in BROWSER_SKIP
        ],
    }
    (out / "rules.json").write_text(json.dumps(rules, indent=1))
    size = (out / "graph.json").stat().st_size
    log(f"exported {len(rfcs)} RFCs, {sum(len(v) for v in edges.values())} edges, {len(rules['derived'])} rules to {out} ({size // 1024} KB)")
