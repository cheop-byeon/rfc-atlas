"""Questions asked of the RFC graph. Each returns plain dicts (JSON-ready)."""

from __future__ import annotations

import re

import relate


def norm(rfc: str) -> str:
    m = re.fullmatch(r"(?i)\s*(rfc)?\s*0*(\d+)\s*", str(rfc))
    if not m:
        raise ValueError(f"not an RFC number: {rfc!r}")
    return f"RFC{m.group(2)}"


TECHNICAL = ["OBSOLETES", "UPDATES", "PART_OF", "REFERENCES_NORMATIVE", "REFERENCES_INFORMATIVE"]
SOCIAL = ["AUTHORED_BY", "FROM_WG"]

DOC = "{id: d.id, title: d.title, year: d.year, status: d.status, obsolete: d.obsolete, wg: d.wg}"


class Atlas:
    def __init__(self, store: str = "data/rfc.rl"):
        self.db = relate.connect(store, read_only=True)

    def _q(self, stmt: str, **params) -> list[dict]:
        return [dict(r) for r in self.db.execute(stmt, params).fetchall()]

    def doc(self, rfc: str) -> dict:
        rows = self._q(f"MATCH (d:RFC {{id: $id}}) RETURN {DOC} AS doc", id=norm(rfc))
        if not rows:
            raise LookupError(f"{norm(rfc)} is not in the index")
        return rows[0]["doc"]

    def current(self, rfc: str) -> dict:
        """Is this RFC current? If not, which live RFCs replace it, and by which chain."""
        doc = self.doc(rfc)
        replaced_by = self._q(
            f"""
            MATCH (:RFC {{id: $id}})-[r:EFFECTIVELY_REPLACED_BY]->(d:RFC)
            RETURN {DOC} AS doc, r.via AS via, r.hops AS hops ORDER BY d.num
            """,
            id=doc["id"],
        )
        return {"rfc": doc, "current": not doc["obsolete"], "replaced_by": replaced_by}

    def spec(self, rfc: str) -> dict:
        """The document set to read today.

        read_with: live RFCs that update the base directly.
        changes_to_updates: live RFCs that update one of those updates (directly or further down),
            listed under each direct update they reach. Context, not part of reading the base.
        dropped_updates: direct updates that were themselves obsoleted, with their replacements.
        """
        start = self.current(rfc)
        bases = [start["rfc"]] if start["current"] else [r["doc"] for r in start["replaced_by"]]
        out = []
        for base in bases:
            read_with = self._q(
                f"""
                MATCH (:RFC {{id: $id}})-[r:IN_EFFECT_WITH]->(d:RFC) WHERE r.hops = 1
                RETURN {DOC} AS doc, r.hops AS hops, r.via AS via ORDER BY d.num
                """,
                id=base["id"],
            )
            # A change can update several of the direct updates at once (RFC 6840 updates
            # 4033, 4034 and 4035), so it is listed under each one it reaches, but only through
            # chains that do not pass another direct update (that one's group already shows it).
            rows = self._q(
                f"""
                MATCH (:RFC {{id: $id}})<-[:UPDATES]-(x:RFC) WHERE NOT x.obsolete
                MATCH p = (x)<-[:UPDATES*1..9]-(d:RFC)
                WHERE all(n IN nodes(p) WHERE NOT n.obsolete) AND d.id <> $id
                  AND none(n IN nodes(p)[1..] WHERE EXISTS {{ MATCH (n)-[:UPDATES]->(:RFC {{id: $id}}) }})
                  AND NOT EXISTS {{ MATCH (d)-[:UPDATES]->(:RFC {{id: $id}}) }}
                WITH x, d, p ORDER BY length(p), reduce(k = '', n IN nodes(p) | k + n.id + ',')
                WITH x, d, collect(p)[0] AS p
                RETURN x.id AS update, {DOC} AS doc, [n IN nodes(p) | n.id] AS via ORDER BY x.num, length(p), d.num
                """,
                id=base["id"],
            )
            groups: dict[str, list[dict]] = {}
            for r in rows:
                groups.setdefault(r["update"], []).append(r)
            changes = [{"update": u, "changes": groups[u]} for u in [r["doc"]["id"] for r in read_with] if u in groups]
            dropped = self._q(
                f"""
                MATCH (:RFC {{id: $id}})<-[:UPDATES]-(d:RFC) WHERE d.obsolete
                OPTIONAL MATCH (d)-[:EFFECTIVELY_REPLACED_BY]->(c:RFC)
                WITH d, collect(c.id) AS replaced_by ORDER BY d.num
                RETURN {DOC} AS doc, replaced_by
                """,
                id=base["id"],
            )
            out.append({"base": base, "read_with": read_with, "changes_to_updates": changes, "dropped_updates": dropped})
        return {"asked": start["rfc"], "current": start["current"], "specs": out}

    def lineage(self, rfc: str) -> dict:
        """Every RFC connected to this one through obsoletes, in either direction, with the edges between them."""
        rid = self.doc(rfc)["id"]
        nodes = self._q(
            f"""
            MATCH (s:RFC {{id: $id}})
            OPTIONAL MATCH (s)-[:OBSOLETES*1..30]-(o:RFC)
            WITH s, collect(DISTINCT o) AS others
            UNWIND [s] + others AS d
            WITH DISTINCT d
            RETURN {DOC} AS doc ORDER BY d.year, d.num
            """,
            id=rid,
        )
        ids = [n["doc"]["id"] for n in nodes]
        edges = self._q(
            """
            MATCH (a:RFC)-[r:OBSOLETES]->(b:RFC)
            WHERE a.id IN $ids AND b.id IN $ids
            RETURN a.id AS src, b.id AS dst, type(r) AS type ORDER BY a.num, b.num
            """,
            ids=ids,
        )
        splits = self._q(
            "MATCH (a:RFC)-[r:SPLIT_INTO|MERGED_INTO]->(b:RFC) WHERE a.id IN $ids RETURN a.id AS src, b.id AS dst, type(r) AS type",
            ids=ids,
        )
        return {"rfc": rid, "nodes": [n["doc"] for n in nodes], "edges": edges, "reshapes": splits}

    def path(self, a: str, b: str, max_hops: int = 8, people: bool = False) -> dict:
        """Shortest labelled connection between two RFCs.

        By default only technical relationships count; people and working groups
        connect almost everything and would drown the answer.
        """
        types = TECHNICAL + (SOCIAL if people else [])
        rows = self._q(
            f"""
            MATCH p = shortestPath((x:RFC {{id: $a}})-[:{'|'.join(types)}*..{int(max_hops)}]-(y:RFC {{id: $b}}))
            RETURN [n IN nodes(p) | {{id: coalesce(n.id, n.name), label: labels(n)[0], title: n.title}}] AS nodes,
                   [r IN relationships(p) | {{type: type(r), tier: r.tier, src: coalesce(startNode(r).id, startNode(r).name), dst: coalesce(endNode(r).id, endNode(r).name)}}] AS rels
            """,
            a=norm(a),
            b=norm(b),
        )
        return {"from": norm(a), "to": norm(b), "via_people": people, "found": bool(rows), **(rows[0] if rows else {})}

    def neighbours(self, rfc: str) -> dict:
        """Every edge touching this RFC, grouped by tier, for the neighbourhood view."""
        rid = self.doc(rfc)["id"]
        rows = self._q(
            """
            MATCH (d:RFC {id: $id})-[r]-(o)
            RETURN type(r) AS type, r.tier AS tier, startNode(r) = d AS outgoing,
                   coalesce(o.id, o.name) AS other, labels(o)[0] AS label, o.title AS title, o.obsolete AS obsolete
            ORDER BY tier, type, other
            """,
            id=rid,
        )
        return {"rfc": rid, "edges": rows}

    def _bases(self, rfc: str) -> tuple[dict, list[dict]]:
        start = self.current(rfc)
        bases = [start["rfc"]] if start["current"] else [r["doc"] for r in start["replaced_by"]]
        return start, bases

    def reading(self, rfc: str, depth: int = 2) -> dict:
        """What must I read to implement this? Normative dependencies, followed to a depth."""
        start, bases = self._bases(rfc)
        rows = self._q(
            f"""
            MATCH p = (s:RFC)-[:DEPENDS_ON*1..{int(depth)}]->(d:RFC)
            WHERE s.id IN $ids AND NOT d.id IN $ids
            WITH d, p ORDER BY length(p), reduce(k = '', n IN nodes(p) | k + n.id + ',')
            WITH d, collect(p)[0] AS p
            OPTIONAL MATCH (d)-[:EFFECTIVELY_REPLACED_BY]->(c:RFC)
            WITH d, p, collect(c.id) AS replaced_by
            RETURN {DOC} AS doc, length(p) AS depth, [n IN nodes(p) | n.id] AS via, replaced_by
            ORDER BY depth, d.num
            """,
            ids=[b["id"] for b in bases],
        )
        return {"asked": start["rfc"], "current": start["current"], "bases": bases, "depth": depth, "documents": rows}

    def impact(self, rfc: str) -> dict:
        """Who depends on this RFC? Live direct dependents, a two-hop count, and the working groups involved."""
        rid = self.doc(rfc)["id"]
        direct = self._q(
            f"""
            MATCH (d:RFC)-[:DEPENDS_ON]->(:RFC {{id: $id}})
            WHERE NOT d.obsolete
            RETURN {DOC} AS doc ORDER BY d.year DESC, d.num DESC
            """,
            id=rid,
        )
        two_hop = self._q(
            """
            MATCH (d:RFC)-[:DEPENDS_ON*1..2]->(:RFC {id: $id})
            WHERE NOT d.obsolete
            RETURN count(DISTINCT d) AS n
            """,
            id=rid,
        )[0]["n"]
        groups = {}
        for r in direct:
            g = r["doc"]["wg"] if r["doc"]["wg"] not in (None, "NON WORKING GROUP") else "(no WG)"
            groups[g] = groups.get(g, 0) + 1
        top = sorted(groups.items(), key=lambda kv: -kv[1])
        return {"rfc": rid, "direct": [r["doc"] for r in direct], "within_two_hops": two_hop, "by_wg": top}

    def health(self, rfc: str | None = None, limit: int = 10) -> dict:
        """Findings worth a look: citations of obsolete RFCs, downrefs, mutual dependencies."""
        if rfc:
            rid = self.doc(rfc)["id"]
            cites = self._q(
                f"""
                MATCH (:RFC {{id: $id}})-[r:CITES_OBSOLETE]->(d:RFC)
                RETURN {DOC} AS doc, r.obsoleted_by AS obsoleted_by, r.already_obsolete AS already_obsolete ORDER BY d.num
                """,
                id=rid,
            )
            downrefs = self._q(
                f"""
                MATCH (:RFC {{id: $id}})-[r:DOWNREF]->(d:RFC)
                RETURN {DOC} AS doc, r.from_status AS from_status, r.in_registry AS in_registry ORDER BY d.num
                """,
                id=rid,
            )
            cycles = self._q(
                f"MATCH (:RFC {{id: $id}})-[:REFERENCE_CYCLE]-(d:RFC) RETURN {DOC} AS doc ORDER BY d.num", id=rid
            )
            cited_while_obsolete = self._q(
                "MATCH (d:RFC)-[:CITES_OBSOLETE]->(:RFC {id: $id}) RETURN count(d) AS n", id=rid
            )[0]["n"]
            return {
                "rfc": self.doc(rid),
                "cites_obsolete": cites,
                "downrefs": downrefs,
                "mutual_dependencies": cycles,
                "live_rfcs_citing_it_while_obsolete": cited_while_obsolete,
            }
        totals = {
            r["type"]: r["n"]
            for r in self._q(
                "MATCH ()-[r:CITES_OBSOLETE|DOWNREF|REFERENCE_CYCLE]->() RETURN type(r) AS type, count(*) AS n"
            )
        }
        most_cited_obsolete = self._q(
            f"""
            MATCH (src:RFC)-[r:CITES_OBSOLETE]->(d:RFC)
            WITH d, count(src) AS n, sum(CASE WHEN r.already_obsolete THEN 1 ELSE 0 END) AS already
            OPTIONAL MATCH (d)-[:EFFECTIVELY_REPLACED_BY]->(c:RFC)
            WITH d, n, already, collect(c.id) AS replaced_by
            RETURN {DOC} AS doc, n AS cited_by_live, already AS cited_after_replacement, replaced_by
            ORDER BY n DESC LIMIT $limit
            """,
            limit=limit,
        )
        return {"totals": totals, "most_cited_obsolete": most_cited_obsolete}
