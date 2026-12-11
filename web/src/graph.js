// Load the exported declared tier into a Relate WASM database, then run the
// derivation rules (the same Cypher the Python build runs) inside it.

const BATCH = 2000;

export function run(db, query, params) {
  const env = JSON.parse(db.execute(query, params ? JSON.stringify(params) : null));
  if (env.error) throw new Error(`${env.error}\n  in: ${query.slice(0, 160)}`);
  return env.rows;
}

function* batches(rows, size = BATCH) {
  for (let i = 0; i < rows.length; i += size) yield rows.slice(i, i + size);
}

export async function loadGraph(db, graph, rules, onStep = () => {}) {
  const tick = () => new Promise((r) => setTimeout(r, 0)); // let the page repaint between steps
  const timings = [];
  const step = async (label, fn) => {
    onStep(label);
    await tick();
    const t = performance.now();
    fn();
    timings.push({ label, ms: Math.round(performance.now() - t) });
  };

  await step("Creating indexes", () => rules.schema.forEach((s) => run(db, s)));

  const f = graph.fields;
  const rfcs = graph.rfcs.map((r) => Object.fromEntries(f.map((k, i) => [k, r[i]])));
  await step(`Loading ${rfcs.length.toLocaleString()} RFCs`, () => {
    for (const rows of batches(rfcs))
      run(
        db,
        `UNWIND $rows AS r CREATE (:RFC {id: r.id, num: r.num, title: r.title, year: r.year, month: r.month,
          status: r.status, pub_status: r.pub_status, stream: r.stream, area: r.area, wg: r.wg, has_errata: r.has_errata})`,
        { rows },
      );
    const series = graph.series.map(([id, kind, num]) => ({ id, kind, num }));
    run(db, "UNWIND $rows AS r CREATE (:Series {id: r.id, kind: r.kind, num: r.num})", { rows: series });
  });

  const e = graph.edges;
  const total = Object.values(e).reduce((n, v) => n + v.length, 0);
  await step(`Loading ${total.toLocaleString()} declared relationships`, () => {
    const load = (type, src, dst, pairs) => {
      for (const rows of batches(pairs.map(([s, t]) => ({ s, t }))))
        run(
          db,
          `UNWIND $rows AS r MATCH (a:${src} {id: r.s}), (b:${dst} {id: r.t})
           CREATE (a)-[:${type} {tier: 'declared'}]->(b)`,
          { rows },
        );
    };
    load("OBSOLETES", "RFC", "RFC", e.OBSOLETES);
    load("UPDATES", "RFC", "RFC", e.UPDATES);
    load("PART_OF", "RFC", "Series", e.PART_OF);
    load("DOWNREF_APPROVED", "RFC", "RFC", e.DOWNREF_APPROVED);
    load("REFERENCES_NORMATIVE", "RFC", "RFC", e.REFERENCES_NORMATIVE.filter((x) => !x[2]));
    load("REFERENCES_NORMATIVE", "RFC", "Series", e.REFERENCES_NORMATIVE.filter((x) => x[2]));
  });

  for (const rule of rules.derived) await step(`Deriving ${rule.name}`, () => run(db, rule.cypher));
  return timings;
}
