// Load the exported graph into Relate WASM under Node and check known answers.
// Usage: node scripts/smoke.mjs   (from web/, after `atlas export`)
import { readFileSync } from "node:fs";
import init, { RelateDb } from "@relate/relate-wasm";
import { loadGraph, run } from "../src/graph.js";
import { makeQueries } from "../src/queries.js";

const read = (p) => readFileSync(new URL(p, import.meta.url));
await init({ module_or_path: read("../node_modules/@relate/relate-wasm/relate_bg.wasm") });
const db = new RelateDb();
const graph = JSON.parse(read("../public/data/graph.json"));
const rules = JSON.parse(read("../public/data/rules.json"));

const t = performance.now();
const timings = await loadGraph(db, graph, rules);
for (const { label, ms } of timings) console.log(`${String(ms).padStart(6)} ms  ${label}`);
console.log(`${Math.round(performance.now() - t)} ms total`);

const counts = run(db, "MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS n ORDER BY type");
console.log(counts.map((r) => `${r.type} ${r.n}`).join(", "));

const replaced = run(db, "MATCH (:RFC {id: 'RFC2616'})-[:EFFECTIVELY_REPLACED_BY]->(d) RETURN d.id AS id ORDER BY d.num");
const ok = JSON.stringify(replaced.map((r) => r.id)) === JSON.stringify(["RFC9110", "RFC9111", "RFC9112"]);
console.log(ok ? "OK  2616 -> 9110, 9111, 9112" : `FAIL ${JSON.stringify(replaced)}`);
const Q = makeQueries(db);
const checks = [
  ["search title", () => Q.search("http semantics")[0]?.id === "RFC9110"],
  ["search number", () => Q.search("rfc 793")[0]?.id === "RFC793"],
  ["spec 2616 -> 3 bases", () => Q.spec("RFC2616").specs.length === 3],
  ["spec 1035 read_with 21", () => Q.spec("RFC1035").specs[0].read_with.length === 21],
  ["spec 1035 groups 4035", () => Q.spec("RFC1035").specs[0].changes.some((g) => g.update.id === "RFC4035")],
  ["lineage 2616 has 9110", () => Q.lineage("RFC2616").nodes.some((n) => n.id === "RFC9110")],
  ["health global top 5226", () => Q.health().most_cited_obsolete[0].doc.id === "RFC5226"],
  ["health 9110 downrefs", () => Q.health("RFC9110").downrefs.length === 9],
  ["health 5226 cited", () => Q.health("RFC5226").cited_while_obsolete.length === 293],
  ["unknown rfc", () => Q.spec("RFC99999") === null],
  ["assess 2616 replaced, 3986 current", () => {
    const rows = Q.assess(["RFC2616", "RFC3986", "RFC99999"]);
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    return rows.length === 2 && by.RFC2616.obsolete && by.RFC2616.replaced_by.length === 3 && !by.RFC3986.obsolete;
  }],
];
let bad = !ok;
for (const [name, fn] of checks) {
  let pass = false;
  try { pass = fn(); } catch (e) { console.log(e.message); }
  console.log(`${pass ? "OK  " : "FAIL"} ${name}`);
  bad ||= !pass;
}
process.exit(bad ? 1 : 0);
