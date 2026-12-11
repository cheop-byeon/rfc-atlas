// Compute map positions for every RFC once, at build time, with ForceAtlas2.
// RFCs pull together when they come from the same working group, or replace, update
// or normatively cite each other, so protocol families form clusters. Citations of
// near-universal documents (RFC 2119 keywords, ABNF, IANA guidelines: cited by
// hundreds of RFCs) say nothing about family and are left out of the layout only.
// RFCs with no recorded links (mostly pre-1990) go on an outer ring, by number.
// Usage: node scripts/layout.mjs   (from web/, after `atlas export`)
import { readFileSync, writeFileSync } from "node:fs";
import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";

const dataDir = new URL("../public/data/", import.meta.url);
const g = JSON.parse(readFileSync(new URL("graph.json", dataDir)));
const ids = g.rfcs.map((r) => r[0]);

// Deterministic start: same input, same map.
let seed = 42;
const opt = JSON.parse(process.env.LAYOUT_OPTS || "{}"); // for experiments
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

const graph = new Graph({ type: "undirected" });
const START = opt.start ?? 10; // small start: let ForceAtlas2 spread nodes out
for (const id of ids) graph.addNode(id, { x: rand() * START, y: rand() * START });

const members = new Map();
for (const [rfc, series] of g.edges.PART_OF) {
  if (!members.has(series)) members.set(series, []);
  members.get(series).push(rfc);
}
const link = (a, b, w) => {
  if (a === b || !graph.hasNode(a) || !graph.hasNode(b)) return;
  if (graph.hasEdge(a, b)) graph.updateEdgeAttribute(a, b, "weight", (x) => x + w);
  else graph.addEdge(a, b, { weight: w });
};
const HUB = 150; // cited normatively by more RFCs than this: boilerplate, not family
const cites = [];
for (const [a, b, isSeries] of g.edges.REFERENCES_NORMATIVE)
  for (const t of isSeries ? members.get(b) || [] : [b]) cites.push([a, t]);
const indeg = new Map();
for (const [, t] of cites) indeg.set(t, (indeg.get(t) || 0) + 1);
const hubs = new Set([...indeg].filter(([, n]) => n > HUB).map(([id]) => id));
console.log(`${hubs.size} hub RFCs left out of the layout's citation pull`);

for (const [a, b] of g.edges.OBSOLETES) link(a, b, 3);
for (const [a, b] of g.edges.UPDATES) link(a, b, 2);
for (const [a, t] of cites) if (!hubs.has(t)) link(a, t, 1);

// Working groups as temporary hub nodes: an RFC is pulled towards its group.
const wgCol = g.fields.indexOf("wg");
for (const r of g.rfcs) {
  const wg = r[wgCol];
  if (!wg || wg === "NON WORKING GROUP") continue;
  const hub = `wg:${wg}`;
  if (!graph.hasNode(hub)) graph.addNode(hub, { x: rand() * START, y: rand() * START });
  link(r[0], hub, 2);
}

const linked = ids.filter((n) => graph.degree(n) > 0);
const isolated = ids.filter((n) => graph.degree(n) === 0);
const core = graph.copy();
for (const n of isolated) core.dropNode(n);

const t = performance.now();
const settings = {
  ...forceAtlas2.inferSettings(core),
  barnesHutOptimize: true,
  linLogMode: opt.linLog ?? false,
  outboundAttractionDistribution: opt.outbound ?? true,
  edgeWeightInfluence: 1,
  gravity: opt.gravity ?? 1,
  scalingRatio: opt.scaling ?? 4,
  strongGravityMode: opt.strong ?? false,
  adjustSizes: false,
};
forceAtlas2.assign(core, { iterations: opt.iterations ?? 1000, settings, getEdgeWeight: "weight" });
console.log(`laid out ${linked.length} linked RFCs in ${Math.round(performance.now() - t)} ms`);

// Quality: typical edge length against typical distance between two random RFCs (lower = tighter families).
{
  const rfcNodes = core.filterNodes((n) => !n.startsWith("wg:"));
  const P = (n) => core.getNodeAttributes(n);
  const d = (a, b) => Math.hypot(P(a).x - P(b).x, P(a).y - P(b).y);
  const median = (v) => v.sort((x, y) => x - y)[Math.floor(v.length / 2)];
  const edgeLen = median(core.filterEdges((e, a, s, t) => !s.startsWith("wg:") && !t.startsWith("wg:")).map((e) => d(...core.extremities(e))));
  const randLen = median(Array.from({ length: 20000 }, () => d(rfcNodes[Math.floor(rand() * rfcNodes.length)], rfcNodes[Math.floor(rand() * rfcNodes.length)])));
  console.log(`edge/random distance ratio: ${(edgeLen / randLen).toFixed(3)}`);
}
if (opt.dry) process.exit(0);

// Normalise the core to a radius of 1000 around its centre, then ring the isolated ones outside it.
for (const n of core.nodes()) if (n.startsWith("wg:")) core.dropNode(n);
const xs = core.mapNodes((n, a) => a.x), ys = core.mapNodes((n, a) => a.y);
const cx = xs.reduce((s, v) => s + v, 0) / xs.length, cy = ys.reduce((s, v) => s + v, 0) / ys.length;
const dists = core.mapNodes((n, a) => Math.hypot(a.x - cx, a.y - cy)).sort((a, b) => a - b);
// Scale so 92% of RFCs fall within radius 1000; small disconnected groups that the
// layout flings far out are pulled in to a band just inside the outer ring.
const r92 = dists[Math.floor(dists.length * 0.92)];
const k = 1000 / r92;
const pos = new Map();
core.forEachNode((n, a) => {
  const dx = (a.x - cx) * k, dy = (a.y - cy) * k;
  const d = Math.hypot(dx, dy);
  const d2 = d <= 1000 ? d : 1000 + 160 * Math.tanh((d - 1000) / 600);
  pos.set(n, d ? [(dx / d) * d2, (dy / d) * d2] : [0, 0]);
});
isolated.sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)));
const ringR = 1260;
isolated.forEach((n, i) => {
  const turn = i / isolated.length;
  const angle = turn * Math.PI * 2 - Math.PI / 2;
  const r = ringR + (i % 3) * 22; // three thin lanes so neighbours don't overlap
  pos.set(n, [Math.cos(angle) * r, Math.sin(angle) * r]);
});

const round = (v) => Math.round(v * 10) / 10;
const out = { ids, x: ids.map((n) => round(pos.get(n)[0])), y: ids.map((n) => round(pos.get(n)[1])), isolated: isolated.length };
writeFileSync(new URL("layout.json", dataDir), JSON.stringify(out));
console.log(`wrote layout.json: ${ids.length} positions, ${isolated.length} on the outer ring`);
