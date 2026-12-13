// The precomputed relationships behind the embedded map and lineage views, and the
// questions asked of them. No DOM or WebGL here, so it also runs under Node (see
// scripts/embed-check.mjs, which compares these answers with Relate's).
export const FORMAT_VERSION = 1;

export function norm(text) {
  const m = String(text).trim().match(/^(?:rfc)?\s*0*(\d+)$/i);
  return m ? `RFC${m[1]}` : null;
}

function adjacency(n, pairs, { reverse = false } = {}) {
  const out = Array.from({ length: n }, () => []);
  for (const p of pairs) {
    const [a, b] = reverse ? [p[1], p[0]] : [p[0], p[1]];
    out[a].push(b);
  }
  return out;
}

export class AtlasData {
  constructor(raw) {
    if (raw.format !== FORMAT_VERSION) throw new Error(`Unsupported atlas data format ${raw.format}`);
    this.raw = raw;
    const f = raw.fields;
    const col = (name) => f.indexOf(name);
    const [cId, cNum, cTitle, cYear, cStatus, cWg] = ["id", "num", "title", "year", "status", "wg"].map(col);
    const n = raw.rfcs.length;
    this.ids = raw.rfcs.map((r) => r[cId]);
    this.index = new Map(this.ids.map((id, i) => [id, i]));

    this.obsoletedBy = adjacency(n, raw.obsoletes, { reverse: true });
    this.obsoletesOut = adjacency(n, raw.obsoletes);
    this.updatedBy = adjacency(n, raw.updates, { reverse: true });
    this.dependsOn = adjacency(n, raw.depends_on);
    this.dependedOnBy = adjacency(n, raw.depends_on, { reverse: true });
    this.readWith = adjacency(n, raw.read_with);
    this.citesObsolete = adjacency(n, raw.cites_obsolete);
    this.replacedBy = Array.from({ length: n }, () => []);
    for (const [a, b, via] of raw.replaced_by) this.replacedBy[a].push({ to: b, via });

    this.docs = raw.rfcs.map((r, i) => ({
      id: r[cId],
      num: r[cNum],
      title: r[cTitle],
      year: r[cYear],
      status: r[cStatus],
      wg: r[cWg],
      obsolete: this.obsoletedBy[i].length > 0,
    }));
  }

  // The shapes AtlasMap was written for: graph.json's rows and edges, and layout.json.
  graphData() {
    const id = (i) => this.ids[i];
    return {
      fields: this.raw.fields,
      rfcs: this.raw.rfcs,
      edges: {
        OBSOLETES: this.raw.obsoletes.map(([a, b]) => [id(a), id(b)]),
        UPDATES: this.raw.updates.map(([a, b]) => [id(a), id(b)]),
        // depends_on already has BCP/STD references resolved to member RFCs.
        REFERENCES_NORMATIVE: this.raw.depends_on.map(([a, b]) => [id(a), id(b), 0]),
        PART_OF: [],
      },
    };
  }

  layout() {
    return { ids: this.ids, x: this.raw.x.map((v) => v ?? 0), y: this.raw.y.map((v) => v ?? 0) };
  }

  doc(id) {
    const i = this.index.get(id);
    return i == null ? null : this.docs[i];
  }

  search(text, limit = 12) {
    const id = norm(text);
    if (id) return this.doc(id) ? [this.doc(id)] : [];
    const words = String(text).toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return this.docs
      .filter((d) => words.every((w) => d.title.toLowerCase().includes(w)))
      .sort((a, b) => a.obsolete - b.obsolete || b.num - a.num)
      .slice(0, limit);
  }

  // Everything the map lights up around one RFC; same sets as queries.js focus().
  focus(id) {
    const i = this.index.get(id);
    if (i == null) return null;
    const ids = (list) => list.map((j) => this.ids[j]);
    const replaced = this.replacedBy[i].slice().sort((a, b) => this.docs[a.to].num - this.docs[b.to].num);
    return {
      doc: this.docs[i],
      replaced_by: replaced.map((r) => this.ids[r.to]),
      chains: replaced.map((r) => ids(r.via)),
      family: ids(this.obsoletesFamily(i).filter((j) => j !== i)),
      read_with: ids(this.readWith[i]),
      dropped: ids(this.updatedBy[i].filter((j) => this.docs[j].obsolete)),
      depends_on: ids(this.dependsOn[i]),
      dependents: ids(this.dependedOnBy[i].filter((j) => !this.docs[j].obsolete)),
      cites_obsolete: ids(this.citesObsolete[i]),
    };
  }

  // Every RFC connected to i through obsoletes links in either direction.
  obsoletesFamily(i) {
    const seen = new Set([i]);
    const queue = [i];
    while (queue.length) {
      const j = queue.shift();
      for (const k of [...this.obsoletesOut[j], ...this.obsoletedBy[j]]) {
        if (!seen.has(k)) {
          seen.add(k);
          queue.push(k);
        }
      }
    }
    return [...seen];
  }

  // Replacement history for the lineage view; same shape as queries.js lineage().
  lineage(id) {
    const i = this.index.get(id);
    if (i == null) return null;
    const members = this.obsoletesFamily(i);
    const inFamily = new Set(members);
    const nodes = members.map((j) => this.docs[j]).sort((a, b) => a.year - b.year || a.num - b.num);
    const edges = [];
    for (const j of members) {
      for (const k of this.obsoletesOut[j]) if (inFamily.has(k)) edges.push({ src: this.ids[j], dst: this.ids[k] });
    }
    return { id, nodes, edges };
  }
}

export async function loadAtlas(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load the RFC map data (${res.status})`);
  return new AtlasData(await res.json());
}
