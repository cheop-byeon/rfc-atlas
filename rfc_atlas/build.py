"""Build the RFC graph in a Relate store.

Tier 1 (declared) is loaded from the RFC index. Tier 2 (derived) is computed
inside Relate with Cypher, so every derived edge carries the rule that made it
and the path it came from.
"""

from __future__ import annotations

import os
import re
import shutil
import time
from pathlib import Path

import relate

from . import datatracker
from .index import Index, parse

BATCH = 2000
DECLARED = {"tier": "declared", "source": "rfc-index"}

SCHEMA = [
    "CREATE CONSTRAINT rfc_id IF NOT EXISTS FOR (n:RFC) REQUIRE n.id IS UNIQUE",
    "CREATE CONSTRAINT series_id IF NOT EXISTS FOR (n:Series) REQUIRE n.id IS UNIQUE",
    "CREATE CONSTRAINT wg_id IF NOT EXISTS FOR (n:WorkingGroup) REQUIRE n.id IS UNIQUE",
    "CREATE CONSTRAINT person_name IF NOT EXISTS FOR (n:Person) REQUIRE n.name IS UNIQUE",
]

# Each derived relationship: (name, what it means, Cypher that creates it).
# Direction convention: (a)-[:OBSOLETES]->(b) means "a obsoletes b".
DERIVED = [
    (
        "obsolete flag",
        "An RFC is obsolete when any RFC obsoletes it.",
        """
        MATCH (d:RFC)
        SET d.obsolete = EXISTS { MATCH (d)<-[:OBSOLETES]-(:RFC) }
        """,
    ),
    (
        "EFFECTIVELY_REPLACED_BY",
        "Follow the obsoletes chain from an obsolete RFC to the live RFCs at its end.",
        """
        MATCH p = (old:RFC)<-[:OBSOLETES*1..20]-(cur:RFC)
        WHERE NOT EXISTS { MATCH (cur)<-[:OBSOLETES]-(:RFC) }
        WITH old, cur, p ORDER BY length(p), reduce(k = '', n IN nodes(p) | k + n.id + ',')
        WITH old, cur, collect(p)[0] AS p
        CREATE (old)-[:EFFECTIVELY_REPLACED_BY {
            tier: 'derived', rule: 'end of obsoletes chain',
            hops: length(p), via: [n IN nodes(p) | n.id]
        }]->(cur)
        """,
    ),
    (
        "SPLIT_INTO",
        "One RFC obsoleted by two or more RFCs.",
        """
        MATCH (old:RFC)<-[:OBSOLETES]-(new:RFC)
        WITH old, collect(new) AS news
        WHERE size(news) >= 2
        UNWIND news AS new
        CREATE (old)-[:SPLIT_INTO {tier: 'derived', rule: 'obsoleted by 2+ RFCs', parts: size(news)}]->(new)
        """,
    ),
    (
        "MERGED_INTO",
        "Two or more RFCs obsoleted by one RFC.",
        """
        MATCH (old:RFC)<-[:OBSOLETES]-(new:RFC)
        WITH new, collect(old) AS olds
        WHERE size(olds) >= 2
        UNWIND olds AS old
        CREATE (old)-[:MERGED_INTO {tier: 'derived', rule: 'one RFC obsoletes 2+ RFCs', parts: size(olds)}]->(new)
        """,
    ),
    (
        "IN_EFFECT_WITH",
        "A live RFC plus the live RFCs that update it, directly or through other live updates.",
        """
        MATCH p = (base:RFC)<-[:UPDATES*1..10]-(u:RFC)
        WHERE NOT base.obsolete AND all(n IN nodes(p) WHERE NOT n.obsolete)
        WITH base, u, p ORDER BY length(p), reduce(k = '', n IN nodes(p) | k + n.id + ',')
        WITH base, u, collect(p)[0] AS p
        CREATE (base)-[:IN_EFFECT_WITH {
            tier: 'derived', rule: 'live update chain',
            hops: length(p), via: [n IN nodes(p) | n.id]
        }]->(u)
        """,
    ),
    (
        "DEPENDS_ON",
        "A normative reference to an RFC, with references to BCP/STD numbers resolved to their member RFCs.",
        """
        CALL {
            MATCH (a:RFC)-[:REFERENCES_NORMATIVE]->(b:RFC) RETURN a, b, null AS series
            UNION
            MATCH (a:RFC)-[:REFERENCES_NORMATIVE]->(s:Series)<-[:PART_OF]-(b:RFC) RETURN a, b, s.id AS series
        }
        WITH a, b, collect(series) AS via
        WHERE a <> b
        CREATE (a)-[:DEPENDS_ON {
            tier: 'derived', rule: 'normative reference, series resolved to members',
            via_series: [x IN via WHERE x IS NOT NULL]
        }]->(b)
        """,
    ),
    (
        "CITES_OBSOLETE",
        "A live RFC depends on an RFC that has been obsoleted. already_obsolete marks citations of a "
        "document that was replaced before the citing RFC was published.",
        """
        MATCH (a:RFC)-[:DEPENDS_ON]->(b:RFC)
        WHERE NOT a.obsolete AND b.obsolete
        MATCH (b)<-[:OBSOLETES]-(o:RFC)
        WITH a, b, collect(o.id) AS obsoleted_by, min(o.year * 100 + o.month) AS replaced_when
        CREATE (a)-[:CITES_OBSOLETE {
            tier: 'derived', rule: 'live RFC depends on an obsolete RFC',
            obsoleted_by: obsoleted_by, already_obsolete: replaced_when < a.year * 100 + a.month
        }]->(b)
        """,
    ),
    (
        "DOWNREF",
        "A standards-track or BCP RFC depends on a document of lower maturity (RFC 3967). "
        "BCPs are not on the maturity ladder, so citing one is never a downref. "
        "Maturity of the citing RFC is taken at publication, of the cited RFC as it stands today. "
        "in_registry is true when the cited RFC has a recorded downref approval (RFC 8067).",
        """
        MATCH (a:RFC)-[:DEPENDS_ON]->(b:RFC)
        WITH a, b,
             CASE a.pub_status WHEN 'INTERNET STANDARD' THEN 3 WHEN 'DRAFT STANDARD' THEN 2
                  WHEN 'PROPOSED STANDARD' THEN 1 WHEN 'BEST CURRENT PRACTICE' THEN 1 ELSE 0 END AS ra,
             CASE b.status WHEN 'INTERNET STANDARD' THEN 3 WHEN 'DRAFT STANDARD' THEN 2
                  WHEN 'PROPOSED STANDARD' THEN 1 WHEN 'BEST CURRENT PRACTICE' THEN 9 ELSE 0 END AS rb
        WHERE ra >= 1 AND rb < ra
        CREATE (a)-[:DOWNREF {
            tier: 'derived', rule: 'normative reference to lower maturity',
            from_status: a.pub_status, to_status: b.status,
            in_registry: EXISTS { MATCH (b)<-[:DOWNREF_APPROVED]-(:RFC) }
        }]->(b)
        """,
    ),
    (
        "REFERENCE_CYCLE",
        "Two RFCs that each depend normatively on the other.",
        """
        MATCH (a:RFC)-[:DEPENDS_ON]->(b:RFC)-[:DEPENDS_ON]->(a)
        WHERE a.num < b.num
        CREATE (a)-[:REFERENCE_CYCLE {tier: 'derived', rule: 'mutual normative dependency', length: 2}]->(b)
        """,
    ),
    (
        "PUBLISHED_WITH",
        "Two RFCs from the same working group, published in the same month, where one cites the other.",
        """
        MATCH (a:RFC)-[:REFERENCES_NORMATIVE|REFERENCES_INFORMATIVE]-(b:RFC)
        WHERE a.num < b.num AND a.wg IS NOT NULL AND a.wg <> 'NON WORKING GROUP'
          AND a.wg = b.wg AND a.year = b.year AND a.month = b.month
        WITH DISTINCT a, b
        CREATE (a)-[:PUBLISHED_WITH {tier: 'derived', rule: 'same WG, same month, cites each other'}]->(b)
        """,
    ),
    (
        "COUPLED_WITH",
        "Two RFCs updated together by at least two of the same later RFCs.",
        """
        MATCH (a:RFC)<-[:UPDATES]-(u:RFC)-[:UPDATES]->(b:RFC)
        WHERE a.num < b.num
        WITH a, b, collect(DISTINCT u.id) AS shared
        WHERE size(shared) >= 2
        CREATE (a)-[:COUPLED_WITH {tier: 'derived', rule: 'updated by the same RFCs', count: size(shared), via: shared}]->(b)
        """,
    ),
]


def _batches(rows: list[dict], size: int = BATCH):
    for i in range(0, len(rows), size):
        yield rows[i : i + size]


def load_declared(db, idx: Index) -> None:
    for stmt in SCHEMA:
        db.execute(stmt)

    for chunk in _batches(idx.series):
        db.execute(
            "UNWIND $rows AS r MERGE (s:Series {id: r.id}) SET s.kind = r.kind, s.num = r.num, s.title = r.title",
            {"rows": chunk},
        )

    rfc_rows = [{k: v for k, v in r.items() if k != "authors"} for r in idx.rfcs]
    for chunk in _batches(rfc_rows):
        db.execute(
            """
            UNWIND $rows AS r
            MERGE (d:RFC {id: r.id})
            SET d.num = r.num, d.title = r.title, d.year = r.year, d.month = r.month,
                d.status = r.status, d.pub_status = r.pub_status, d.stream = r.stream,
                d.area = r.area, d.wg = r.wg, d.pages = r.pages, d.abstract = r.abstract,
                d.keywords = r.keywords, d.draft = r.draft, d.has_errata = r.has_errata
            """,
            {"rows": chunk},
        )

    wg_rows = [{"rfc": r["id"], "wg": r["wg"]} for r in idx.rfcs if r["wg"] and r["wg"] != "NON WORKING GROUP"]
    for chunk in _batches(wg_rows):
        db.execute(
            """
            UNWIND $rows AS r
            MATCH (d:RFC {id: r.rfc})
            MERGE (g:WorkingGroup {id: r.wg})
            CREATE (d)-[:FROM_WG {tier: $tier, source: $source}]->(g)
            """,
            {"rows": chunk, **DECLARED},
        )

    author_rows = [{"rfc": r["id"], "name": a, "pos": i} for r in idx.rfcs for i, a in enumerate(r["authors"])]
    for chunk in _batches(author_rows):
        db.execute(
            """
            UNWIND $rows AS r
            MATCH (d:RFC {id: r.rfc})
            MERGE (p:Person {name: r.name})
            CREATE (d)-[:AUTHORED_BY {tier: $tier, source: $source, position: r.pos}]->(p)
            """,
            {"rows": chunk, **DECLARED},
        )

    for kind, query in (
        ("OBSOLETES", "MATCH (a:RFC {id: r.src}), (b:RFC {id: r.dst}) CREATE (a)-[:OBSOLETES {tier: $tier, source: $source}]->(b)"),
        ("UPDATES", "MATCH (a:RFC {id: r.src}), (b:RFC {id: r.dst}) CREATE (a)-[:UPDATES {tier: $tier, source: $source}]->(b)"),
        ("PART_OF", "MATCH (a:RFC {id: r.src}), (b:Series {id: r.dst}) CREATE (a)-[:PART_OF {tier: $tier, source: $source}]->(b)"),
    ):
        rows = [e for e in idx.edges if e["type"] == kind]
        for chunk in _batches(rows):
            db.execute(f"UNWIND $rows AS r {query}", {"rows": chunk, **DECLARED})


def load_references(db, idx: Index, dt_dir: Path, log=print) -> None:
    """Declared tier from the datatracker: references and downref approvals."""
    known = {r["id"] for r in idx.rfcs} | {s["id"] for s in idx.series}
    source = {"tier": "declared", "source": "datatracker"}

    for slug, rel in (("refnorm", "REFERENCES_NORMATIVE"), ("refinfo", "REFERENCES_INFORMATIVE")):
        rows, skipped = {}, 0
        for r in datatracker.load(dt_dir / f"{slug}.jsonl"):
            src, dst = datatracker.node_id(r["src"]), datatracker.node_id(r["dst"])
            if not src or not dst or src[1] not in known or dst[1] not in known:
                skipped += 1  # drafts and documents outside the index
                continue
            rows[(src[1], dst[0], dst[1])] = {"src": src[1], "dst": dst[1], "label": dst[0]}
        for label in ("RFC", "Series"):
            part = [r for r in rows.values() if r["label"] == label]
            for chunk in _batches(part):
                db.execute(
                    f"UNWIND $rows AS r MATCH (a:RFC {{id: r.src}}), (b:{label} {{id: r.dst}}) "
                    f"CREATE (a)-[:{rel} {{tier: $tier, source: $source}}]->(b)",
                    {"rows": chunk, **source},
                )
        log(f"  {rel}: {len(rows)} edges ({skipped} rows to drafts or unknown documents skipped)")

    # Downref approvals are recorded on the draft; map it to the RFC it became.
    rfc_of_draft = {re.sub(r"-\d+$", "", r["draft"]): r["id"] for r in idx.rfcs if r["draft"]}
    rows = []
    for r in datatracker.load(dt_dir / "downref-approval.jsonl"):
        src, dst = rfc_of_draft.get(r["src"]), datatracker.node_id(r["dst"])
        if src and dst and dst[0] == "RFC" and dst[1] in known:
            rows.append({"src": src, "dst": dst[1]})
    db.execute(
        "UNWIND $rows AS r MATCH (a:RFC {id: r.src}), (b:RFC {id: r.dst}) "
        "CREATE (a)-[:DOWNREF_APPROVED {tier: $tier, source: $source}]->(b)",
        {"rows": rows, **source},
    )
    log(f"  DOWNREF_APPROVED: {len(rows)} edges")


# What each declared relationship means, for the graph's own description (see describe()).
DECLARED_MEANINGS = {
    "OBSOLETES": "(a)-[:OBSOLETES]->(b): a replaces b entirely; b is no longer the reference. From the RFC index.",
    "UPDATES": "(a)-[:UPDATES]->(b): a changes or adds to part of b; b stays in force. From the RFC index.",
    "PART_OF": "(rfc)-[:PART_OF]->(series): the RFC is a member of a BCP, STD or FYI number. From the RFC index.",
    "FROM_WG": "(rfc)-[:FROM_WG]->(wg): the IETF working group that produced the RFC. From the RFC index.",
    "AUTHORED_BY": "(rfc)-[:AUTHORED_BY]->(person): an author or editor; position = order on the title page. From the RFC index.",
    "REFERENCES_NORMATIVE": "(a)-[:REFERENCES_NORMATIVE]->(b): a cannot be implemented without b (b is an RFC or a BCP/STD number). From the IETF datatracker.",
    "REFERENCES_INFORMATIVE": "(a)-[:REFERENCES_INFORMATIVE]->(b): a cites b for background only. From the IETF datatracker.",
    "DOWNREF_APPROVED": "(a)-[:DOWNREF_APPROVED]->(b): the IESG approved a's normative reference to lower-maturity b (RFC 3967, RFC 8067). From the IETF datatracker.",
}


def describe(db) -> None:
    """Store what every relationship type means as (:RelationshipType) nodes, so an agent
    connected over MCP can read the graph's documentation with one query."""
    rows = [{"name": k, "tier": "declared", "meaning": v, "rule": None} for k, v in DECLARED_MEANINGS.items()]
    rows += [
        {"name": n, "tier": "derived", "meaning": m, "rule": " ".join(c.split())}
        for n, m, c in DERIVED
        if n.isupper()
    ]
    rows.append(
        {
            "name": "RFC.obsolete",
            "tier": "derived",
            "meaning": "Node property: true when any RFC obsoletes this one.",
            "rule": " ".join(DERIVED[0][2].split()),
        }
    )
    db.execute(
        """
        UNWIND $rows AS r
        CREATE (t:RelationshipType {name: r.name, tier: r.tier, meaning: r.meaning, rule: r.rule})
        WITH t
        OPTIONAL MATCH ()-[x]->() WHERE type(x) = t.name
        WITH t, count(x) AS n
        SET t.count = n
        """,
        {"rows": rows},
    )
    db.execute(
        "MATCH (t:RelationshipType {name: 'RFC.obsolete'}) MATCH (d:RFC) WHERE d.obsolete "
        "WITH t, count(d) AS n SET t.count = n"
    )


def derive(db, log=print) -> None:
    for name, _meaning, query in DERIVED:
        t = time.perf_counter()
        db.execute(query)
        log(f"  derived {name:<24} {time.perf_counter() - t:5.1f}s")


def build(index_path: str | Path, store: str | Path, datatracker_dir: str | Path | None = "data/datatracker", log=print) -> None:
    store = Path(store)
    dt_dir = Path(datatracker_dir) if datatracker_dir else None
    if store.exists():
        shutil.rmtree(store) if store.is_dir() else store.unlink()
    os.environ.setdefault("RELATE_DURABILITY_MODE", "everysecond")

    t = time.perf_counter()
    idx = parse(index_path)
    log(f"parsed {len(idx.rfcs)} RFCs, {len(idx.series)} series, {len(idx.edges)} declared edges")

    with relate.connect(str(store)) as db:
        load_declared(db, idx)
        if dt_dir and (dt_dir / "refnorm.jsonl").exists():
            load_references(db, idx, dt_dir, log)
        else:
            log("  no datatracker data: skipping references (run `atlas fetch`)")
        log(f"loaded declared tier in {time.perf_counter() - t:.1f}s")
        derive(db, log)
        describe(db)
        counts = db.execute(
            "MATCH ()-[r]->() RETURN r.tier AS tier, type(r) AS type, count(*) AS n ORDER BY tier, type"
        ).fetchall()
        for row in counts:
            log(f"  {row['tier']:<9} {row['type']:<24} {row['n']:>6}")
    log(f"built {store} in {time.perf_counter() - t:.1f}s")
