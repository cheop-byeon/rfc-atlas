// Lineage layout: one column per publication year, oldest left. Within a column,
// RFCs are ordered by the average row of the RFCs they replace, which keeps
// replacement chains roughly horizontal and crossings few.

const COL = 178, BOX_W = 150, BOX_H = 48, ROW = 62, PAD_X = 24, TOP = 44;

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// Family members often share a long prefix ("Hypertext Transfer Protocol (HTTP/1.1): Caching").
// Show the part that tells them apart, and the common long names in their usual short form.
// A long name followed by its own abbreviation, "Transport Layer Security (TLS)", collapses to the
// abbreviation in brackets; without one, the usual short form is used.
const NAMES = [
  [/Hypertext Transfer Protocol(?: \(([^)]+)\))?/gi, "HTTP"],
  [/Transport Layer Security(?: \(([^)]+)\))?/gi, "TLS"],
  [/Domain Name System(?: \(([^)]+)\))?/gi, "DNS"],
  [/Internet Protocol(?: \(([^)]+)\))?/gi, "IP"],
];
function label(title) {
  let t = title;
  const colon = t.lastIndexOf(": ");
  if (colon > 0 && t.length - colon > 8) t = t.slice(colon + 2);
  for (const [re, to] of NAMES) t = t.replace(re, (_, abbr) => abbr || to);
  return t.replace(/^The /, "");
}

// `href` builds each box's link; hosts can also catch clicks through the data-rfc attribute.
export function lineageSvg({ id, nodes, edges }, { href = (n) => `#/spec/${n.num}` } = {}) {
  const years = [...new Set(nodes.map((n) => n.year))].sort((a, b) => a - b);
  const replaces = new Map(); // newer id -> [older ids]
  for (const e of edges) {
    if (!replaces.has(e.src)) replaces.set(e.src, []);
    replaces.get(e.src).push(e.dst);
  }
  const pos = new Map();
  let maxRows = 1;
  years.forEach((year, col) => {
    const inCol = nodes.filter((n) => n.year === year);
    const key = (n) => {
      const rows = (replaces.get(n.id) || []).filter((o) => pos.has(o)).map((o) => pos.get(o).row);
      return rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : Infinity;
    };
    inCol.sort((a, b) => key(a) - key(b) || a.num - b.num);
    const used = new Set();
    for (const n of inCol) {
      let want = Number.isFinite(key(n)) ? Math.round(key(n)) : 0;
      while (used.has(want)) want++;
      used.add(want);
      pos.set(n.id, { col, row: want });
      maxRows = Math.max(maxRows, want + 1);
    }
  });

  const x = (p) => PAD_X + p.col * COL;
  const y = (p) => TOP + p.row * ROW;
  const width = PAD_X * 2 + (years.length - 1) * COL + BOX_W;
  const height = TOP + maxRows * ROW + 8;

  const grid = years
    .map((yr, col) => {
      const cx = PAD_X + col * COL + BOX_W / 2;
      return `<text class="yr" x="${cx}" y="22" text-anchor="middle">${yr}</text>
              <line class="grid" x1="${cx}" x2="${cx}" y1="30" y2="${height - 4}" stroke-dasharray="2 4"/>`;
    })
    .join("");

  const paths = edges
    .map((e) => {
      const a = pos.get(e.dst), b = pos.get(e.src); // older -> newer
      if (!a || !b) return "";
      const y1 = y(a) + BOX_H / 2, y2 = y(b) + BOX_H / 2;
      if (a.col === b.col) {
        const xr = x(a) + BOX_W;
        return `<path class="edge" d="M${xr} ${y1} C${xr + 26} ${y1}, ${xr + 26} ${y2}, ${xr} ${y2}" marker-end="url(#arr)"/>`;
      }
      const x1 = x(a) + BOX_W, x2 = x(b) - 2, mid = (x1 + x2) / 2;
      return `<path class="edge" d="M${x1} ${y1} C${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}" marker-end="url(#arr)"/>`;
    })
    .join("");

  const boxes = nodes
    .map((n) => {
      const p = pos.get(n.id);
      const cls = ["node", n.obsolete ? "old" : "live", n.id === id ? "focus" : ""].join(" ");
      return `<a href="${esc(href(n))}" data-rfc="${n.num}"><g class="${cls}" transform="translate(${x(p)} ${y(p)})">
        <title>${esc(`${n.id} (${n.year}) ${n.title}${n.obsolete ? " — obsolete" : " — current"}`)}</title>
        <rect width="${BOX_W}" height="${BOX_H}" rx="7"/>
        <text class="id" x="10" y="19">RFC ${n.num}</text>
        <text class="t" x="10" y="36">${esc(short(label(n.title), 25))}</text>
      </g></a>`;
    })
    .join("");

  return `<svg class="lineage" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img"
      aria-label="Replacement history of ${esc(id)}: ${nodes.length} RFCs">
    <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0 0L10 5L0 10z" fill="var(--faint)"/></marker></defs>
    ${grid}${paths}${boxes}</svg>`;
}
