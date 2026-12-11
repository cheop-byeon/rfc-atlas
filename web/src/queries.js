// The questions the views ask. Same Cypher as rfc_atlas/queries.py.
import { run } from "./graph.js";

const DOC = "{id: d.id, num: d.num, title: d.title, year: d.year, status: d.status, obsolete: d.obsolete, wg: d.wg}";

export function norm(text) {
  const m = String(text).trim().match(/^(?:rfc)?\s*0*(\d+)$/i);
  return m ? `RFC${m[1]}` : null;
}

export function makeQueries(db) {
  const q = (stmt, params) => run(db, stmt, params);

  const doc = (id) => q(`MATCH (d:RFC {id: $id}) RETURN ${DOC} AS doc`, { id })[0]?.doc ?? null;

  function current(id) {
    const d = doc(id);
    if (!d) return null;
    const replaced_by = q(
      `MATCH (:RFC {id: $id})-[r:EFFECTIVELY_REPLACED_BY]->(d:RFC)
       RETURN ${DOC} AS doc, r.via AS via, r.hops AS hops ORDER BY d.num`,
      { id },
    );
    return { rfc: d, current: !d.obsolete, replaced_by };
  }

  return {
    search(text) {
      const id = norm(text);
      if (id) return doc(id) ? [doc(id)] : [];
      const words = String(text).toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) return [];
      return q(
        `MATCH (d:RFC) WHERE all(w IN $words WHERE toLower(d.title) CONTAINS w)
         RETURN ${DOC} AS doc ORDER BY d.obsolete, d.num DESC LIMIT 12`,
        { words },
      ).map((r) => r.doc);
    },

    // Everything the map lights up around one RFC, each set from a derived relationship.
    focus(id) {
      const d = doc(id);
      if (!d) return null;
      const ids = (stmt) => q(stmt, { id }).map((r) => r.id);
      const replaced = q(
        `MATCH (:RFC {id: $id})-[r:EFFECTIVELY_REPLACED_BY]->(c:RFC) RETURN c.id AS id, r.via AS via ORDER BY c.num`,
        { id },
      );
      return {
        doc: d,
        replaced_by: replaced.map((r) => r.id),
        chains: replaced.map((r) => r.via),
        family: ids(`MATCH (:RFC {id: $id})-[:OBSOLETES*1..30]-(o:RFC) RETURN DISTINCT o.id AS id`),
        read_with: ids(`MATCH (:RFC {id: $id})-[r:IN_EFFECT_WITH]->(u:RFC) WHERE r.hops = 1 RETURN u.id AS id`),
        dropped: ids(`MATCH (:RFC {id: $id})<-[:UPDATES]-(u:RFC) WHERE u.obsolete RETURN u.id AS id`),
        depends_on: ids(`MATCH (:RFC {id: $id})-[:DEPENDS_ON]->(x:RFC) RETURN x.id AS id`),
        dependents: ids(`MATCH (:RFC {id: $id})<-[:DEPENDS_ON]-(x:RFC) WHERE NOT x.obsolete RETURN x.id AS id`),
        cites_obsolete: ids(`MATCH (:RFC {id: $id})-[:CITES_OBSOLETE]->(x:RFC) RETURN x.id AS id`),
        downrefs: ids(`MATCH (:RFC {id: $id})-[r:DOWNREF]->(x:RFC) WHERE NOT r.in_registry RETURN x.id AS id`),
      };
    },

    // Spec drift: the graph's verdict on every RFC a codebase cites. Same query as rfc_atlas/scan.py.
    assess(ids) {
      const rows = q(
        `UNWIND $ids AS id
         MATCH (d:RFC {id: id})
         OPTIONAL MATCH (d)-[r:EFFECTIVELY_REPLACED_BY]->(c:RFC)
         WITH d, collect(CASE WHEN c IS NULL THEN null ELSE {id: c.id, title: c.title, year: c.year, via: r.via} END) AS repl
         OPTIONAL MATCH (d)-[u:IN_EFFECT_WITH]->(:RFC) WHERE u.hops = 1
         WITH d, repl, count(u) AS live_updates
         OPTIONAL MATCH (d)<-[:UPDATES]-(w:RFC) WHERE d.obsolete AND NOT w.obsolete
         WITH d, repl, live_updates, w, CASE WHEN w IS NULL THEN 0 ELSE size([(w)<-[:DEPENDS_ON]-(x) | x]) END AS used
         ORDER BY used DESC
         WITH d, repl, live_updates, collect(w.id) AS changed_by
         RETURN d.id AS id, d.num AS num, d.title AS title, d.year AS year, d.status AS status,
                d.obsolete AS obsolete, [x IN repl WHERE x IS NOT NULL] AS replaced_by, live_updates, changed_by
         ORDER BY d.num`,
        { ids },
      );
      return rows;
    },

    // Whole-map lenses: [id, weight] pairs, plus the RFCs on the other end where it helps.
    lens(name) {
      if (name === "cited-obsolete") {
        const rows = q(`MATCH (s:RFC)-[:CITES_OBSOLETE]->(d:RFC) RETURN d.id AS id, count(s) AS n, collect(s.id) AS by`);
        return { targets: rows.map((r) => [r.id, r.n]), sources: [...new Set(rows.flatMap((r) => r.by))] };
      }
      if (name === "downrefs") {
        const rows = q(
          `MATCH (s:RFC)-[r:DOWNREF]->(d:RFC) WHERE NOT r.in_registry RETURN d.id AS id, count(s) AS n, collect(s.id) AS by`,
        );
        return { targets: rows.map((r) => [r.id, r.n]), sources: [...new Set(rows.flatMap((r) => r.by))] };
      }
      if (name === "cycles") {
        const rows = q(`MATCH (a:RFC)-[:REFERENCE_CYCLE]-(b:RFC) RETURN a.id AS id, count(b) AS n`);
        return { targets: rows.map((r) => [r.id, r.n]), sources: [] };
      }
      if (name === "most-depended") {
        const rows = q(
          `MATCH (s:RFC)-[:DEPENDS_ON]->(d:RFC) WHERE NOT s.obsolete WITH d, count(s) AS n WHERE n >= 40
           RETURN d.id AS id, n ORDER BY n DESC`,
        );
        return { targets: rows.map((r) => [r.id, r.n]), sources: [] };
      }
      throw new Error(`unknown lens ${name}`);
    },

    stats() {
      return q("MATCH ()-[r]->() RETURN r.tier AS tier, count(*) AS n ORDER BY tier");
    },

    spec(id) {
      const start = current(id);
      if (!start) return null;
      const bases = start.current ? [start.rfc] : start.replaced_by.map((r) => r.doc);
      const specs = bases.map((base) => {
        const read_with = q(
          `MATCH (:RFC {id: $id})-[r:IN_EFFECT_WITH]->(d:RFC) WHERE r.hops = 1
           RETURN ${DOC} AS doc, r.hops AS hops, r.via AS via ORDER BY d.num`,
          { id: base.id },
        );
        // A change can update several of the direct updates at once, so it is listed under each.
        const rows = q(
          `MATCH (:RFC {id: $id})<-[:UPDATES]-(x:RFC) WHERE NOT x.obsolete
           MATCH p = (x)<-[:UPDATES*1..9]-(d:RFC)
           WHERE all(n IN nodes(p) WHERE NOT n.obsolete) AND d.id <> $id
             AND none(n IN nodes(p)[1..] WHERE EXISTS { MATCH (n)-[:UPDATES]->(:RFC {id: $id}) })
             AND NOT EXISTS { MATCH (d)-[:UPDATES]->(:RFC {id: $id}) }
           WITH x, d, p ORDER BY length(p), reduce(k = '', n IN nodes(p) | k + n.id + ',')
           WITH x, d, collect(p)[0] AS p
           RETURN x.id AS update, ${DOC} AS doc, [n IN nodes(p) | n.id] AS via ORDER BY x.num, length(p), d.num`,
          { id: base.id },
        );
        const groups = new Map();
        for (const r of rows) {
          if (!groups.has(r.update)) groups.set(r.update, []);
          groups.get(r.update).push(r);
        }
        const changes = read_with
          .filter((r) => groups.has(r.doc.id))
          .map((r) => ({ update: r.doc, changes: groups.get(r.doc.id) }));
        const changed = new Set(rows.map((r) => r.doc.id)).size;
        const dropped = q(
          `MATCH (:RFC {id: $id})<-[:UPDATES]-(d:RFC) WHERE d.obsolete
           OPTIONAL MATCH (d)-[:EFFECTIVELY_REPLACED_BY]->(c:RFC)
           WITH d, collect(c.id) AS replaced_by ORDER BY d.num
           RETURN ${DOC} AS doc, replaced_by`,
          { id: base.id },
        );
        return { base, read_with, changes, changed, dropped };
      });
      return { ...start, specs };
    },

    lineage(id) {
      if (!doc(id)) return null;
      const nodes = q(
        `MATCH (s:RFC {id: $id})
         OPTIONAL MATCH (s)-[:OBSOLETES*1..30]-(o:RFC)
         WITH s, collect(DISTINCT o) AS others
         UNWIND [s] + others AS d
         WITH DISTINCT d
         RETURN ${DOC} AS doc ORDER BY d.year, d.num`,
        { id },
      ).map((r) => r.doc);
      const ids = nodes.map((n) => n.id);
      const edges = q(
        `MATCH (a:RFC)-[:OBSOLETES]->(b:RFC) WHERE a.id IN $ids AND b.id IN $ids
         RETURN a.id AS src, b.id AS dst`,
        { ids },
      );
      return { id, nodes, edges };
    },

    health(id) {
      if (!id) {
        const totals = Object.fromEntries(
          q("MATCH ()-[r:CITES_OBSOLETE|DOWNREF|REFERENCE_CYCLE]->() RETURN type(r) AS type, count(*) AS n").map(
            (r) => [r.type, r.n],
          ),
        );
        const downrefs_outside_registry = q(
          "MATCH ()-[r:DOWNREF]->() WHERE NOT r.in_registry RETURN count(*) AS n",
        )[0].n;
        const most_cited_obsolete = q(
          `MATCH (src:RFC)-[r:CITES_OBSOLETE]->(d:RFC)
           WITH d, count(src) AS n, sum(CASE WHEN r.already_obsolete THEN 1 ELSE 0 END) AS already
           OPTIONAL MATCH (d)-[:EFFECTIVELY_REPLACED_BY]->(c:RFC)
           WITH d, n, already, collect(c.id) AS replaced_by
           RETURN ${DOC} AS doc, n, already, replaced_by ORDER BY n DESC LIMIT 15`,
        );
        return { totals, downrefs_outside_registry, most_cited_obsolete };
      }
      const d = doc(id);
      if (!d) return null;
      return {
        rfc: d,
        cites_obsolete: q(
          `MATCH (:RFC {id: $id})-[r:CITES_OBSOLETE]->(d:RFC)
           RETURN ${DOC} AS doc, r.obsoleted_by AS obsoleted_by, r.already_obsolete AS already ORDER BY d.num`,
          { id },
        ),
        downrefs: q(
          `MATCH (:RFC {id: $id})-[r:DOWNREF]->(d:RFC)
           RETURN ${DOC} AS doc, r.in_registry AS in_registry ORDER BY d.num`,
          { id },
        ),
        cycles: q(`MATCH (:RFC {id: $id})-[:REFERENCE_CYCLE]-(d:RFC) RETURN ${DOC} AS doc ORDER BY d.num`, { id }),
        cited_while_obsolete: q(
          `MATCH (s:RFC)-[r:CITES_OBSOLETE]->(:RFC {id: $id})
           RETURN ${DOC.replaceAll("d.", "s.")} AS doc, r.already_obsolete AS already ORDER BY s.year DESC, s.num DESC`,
          { id },
        ),
      };
    },
  };
}
