// Check that the embed build (src/embed.js over `atlas export-embed` data) gives the
// same focus and lineage answers as the Relate queries the site runs.
// Usage: node scripts/embed-check.mjs   (from web/, after `atlas export` and `atlas export-embed`)
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import init, { RelateDb } from "@relate/relate-wasm";
import { AtlasData } from "../src/atlas-data.js";
import { loadGraph } from "../src/graph.js";
import { makeQueries } from "../src/queries.js";

const read = (p) => readFileSync(new URL(p, import.meta.url));
await init({ module_or_path: read("../node_modules/@relate/relate-wasm/relate_bg.wasm") });
const db = new RelateDb();
await loadGraph(db, JSON.parse(read("../public/data/graph.json")), JSON.parse(read("../public/data/rules.json")));
const Q = makeQueries(db);
const atlas = new AtlasData(JSON.parse(gunzipSync(read("../dist-embed/atlas-data.json.gz"))));

const sorted = (xs) => [...xs].sort();
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const KEYS = ["replaced_by", "family", "read_with", "dropped", "depends_on", "dependents", "cites_obsolete"];
const sample = ["RFC2616", "RFC1035", "RFC3986", "RFC9110", "RFC793", "RFC5246", "RFC2119", "RFC822", "RFC6817", "RFC1"];
for (let n = 100; n <= 9800; n += 700) sample.push(`RFC${n}`);

let failed = 0;
for (const id of sample) {
  const want = Q.focus(id), got = atlas.focus(id);
  if (!want || !got) {
    if (!want !== !got) { console.log(`FAIL ${id}: one side missing`); failed++; }
    continue;
  }
  // Relate's OBSOLETES*1..30 can come back round to the RFC itself where the family has a
  // diamond (a split then a merge); the map draws the RFC as "self" either way.
  want.family = want.family.filter((x) => x !== id);
  for (const k of KEYS) {
    if (!same(want[k], got[k])) { console.log(`FAIL ${id} ${k}: relate ${want[k].length}, embed ${got[k].length}`); failed++; }
  }
  if (!same(want.chains.flat(), got.chains.flat())) { console.log(`FAIL ${id} chains`); failed++; }
  const wl = Q.lineage(id), gl = atlas.lineage(id);
  if (!same(wl.nodes.map((x) => x.id), gl.nodes.map((x) => x.id)) || !same(wl.edges.map((e) => e.src + ">" + e.dst), gl.edges.map((e) => e.src + ">" + e.dst))) {
    console.log(`FAIL ${id} lineage`); failed++;
  }
}
console.log(failed ? `${failed} mismatches` : `OK  focus and lineage match Relate for ${sample.length} RFCs`);
process.exit(failed ? 1 : 0);
