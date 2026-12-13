// The atlas: every RFC on one WebGL map (sigma.js), positioned by build-time
// ForceAtlas2, coloured by IETF area. Focus, lenses and the time-lapse only change
// how nodes and edges are drawn (reducers); the data behind them comes from Relate.
import Graph from "graphology";
import Sigma from "sigma";

export const AREAS = [
  { key: "int", name: "Internet", color: "#5b9dff", codes: ["int", "ipng", "osi"] },
  { key: "rtg", name: "Routing", color: "#22d3ee", codes: ["rtg"] },
  { key: "sec", name: "Security", color: "#f472b6", codes: ["sec"] },
  { key: "art", name: "Applications & real-time", color: "#a78bfa", codes: ["app", "art", "rai", "usv"] },
  { key: "tsv", name: "Transport", color: "#34d399", codes: ["tsv", "wit"] },
  { key: "ops", name: "Operations & management", color: "#fbbf24", codes: ["ops", "mgt", "ops-old"] },
  { key: "gen", name: "General", color: "#e2e8f0", codes: ["gen", "sub"] },
  { key: "other", name: "Other streams & early RFCs", color: "#7c8aa5", codes: [] },
];
const AREA_OF = new Map(AREAS.flatMap((a) => a.codes.map((c) => [c, a])));
const areaOf = (code) => AREA_OF.get(code) || AREAS.at(-1);

// Roles around a focused RFC, strongest first. Colours are fixed so the panel key matches.
export const ROLES = [
  { key: "self", name: "This RFC", color: "#ffffff" },
  { key: "replaced_by", name: "Replaced by (current)", color: "#4ade80" },
  { key: "family", name: "Replacement family", color: "#86efac" },
  { key: "read_with", name: "Read with (live updates)", color: "#38bdf8" },
  { key: "cites_obsolete", name: "Cites, but obsolete", color: "#fb923c" },
  { key: "dropped", name: "Updates that no longer apply", color: "#fdba74" },
  { key: "depends_on", name: "Depends on", color: "#c4b5fd" },
  { key: "dependents", name: "Depended on by (live)", color: "#f9a8d4" },
];

// Roles for a scanned project ("constellation"): what its code cites, and where the replaced ones went.
export const SCAN_ROLES = [
  { key: "cited_replaced", name: "Cited, but replaced", color: "#fb923c" },
  { key: "replacement", name: "Read today instead", color: "#4ade80" },
  { key: "chain", name: "Replacement chain", color: "#86efac" },
  { key: "cited_updates", name: "Cited, current, with later updates", color: "#38bdf8" },
  { key: "cited_current", name: "Cited, current", color: "#e2e8f0" },
];
const ALL_ROLES = new Map([...ROLES, ...SCAN_ROLES].map((r) => [r.key, r]));
const LABELLED = new Set(["self", "replaced_by", "cited_replaced", "replacement"]);

// Colours that depend on the page background. The defaults suit this site's dark
// canvas; a host page with a light theme passes its own (see AtlasMap's `theme`),
// optionally with `areas: {key: colour}` to replace area colours that would be
// too pale on a light background.
export const DARK_THEME = {
  dim: "#1b2333",
  dimEdge: "rgba(120,140,170,0.035)",
  label: "#e5e9f0",
  justPublished: "#ffffff",
  overviewEdge: "rgba(170,190,220,0.16)",
  hoverEdge: "rgba(255,255,255,0.45)",
};

function hexToRgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const NAMES = [
  [/Hypertext Transfer Protocol(?: \(([^)]+)\))?/gi, "HTTP"],
  [/Transport Layer Security(?: \(([^)]+)\))?/gi, "TLS"],
  [/Domain Name System(?: \(([^)]+)\))?/gi, "DNS"],
  [/Internet Protocol(?: \(([^)]+)\))?/gi, "IP"],
];
export function shortTitle(title) {
  let t = title || "";
  for (const [re, to] of NAMES) t = t.replace(re, (_, abbr) => abbr || to);
  t = t.replace(/^The /, "");
  return t.length > 42 ? `${t.slice(0, 41)}…` : t;
}

export class AtlasMap {
  constructor(container, graphData, layout, { onSelect, onHover, theme } = {}) {
    this.theme = { ...DARK_THEME, ...theme };
    this.onSelect = onSelect || (() => {});
    this.onHover = onHover || (() => {});
    this.focus = null; // Map id -> role key
    this.focusId = null;
    this.lens = null; // { weights: Map id -> n, sources: Set, max }
    this.year = null; // time-lapse cutoff, null = show all
    this.hovered = null;
    this.areaFilter = null;

    const f = graphData.fields;
    const col = (name) => f.indexOf(name);
    const pos = new Map(layout.ids.map((id, i) => [id, [layout.x[i], layout.y[i]]]));

    // Year each RFC was first obsoleted, for the time-lapse.
    const year = new Map(graphData.rfcs.map((r) => [r[0], r[col("year")]]));
    this.obsoletedIn = new Map();
    for (const [newer, older] of graphData.edges.OBSOLETES) {
      const y = year.get(newer);
      if (!this.obsoletedIn.has(older) || y < this.obsoletedIn.get(older)) this.obsoletedIn.set(older, y);
    }

    // How many RFCs depend on each one normatively (series resolved), for node size.
    const members = new Map();
    for (const [rfc, s] of graphData.edges.PART_OF) (members.get(s) || members.set(s, []).get(s)).push(rfc);
    const indeg = new Map();
    const g = new Graph({ type: "undirected", multi: false });
    this.graph = g;

    for (const r of graphData.rfcs) {
      const id = r[0];
      const [x, y] = pos.get(id) || [0, 0];
      const area = areaOf(r[col("area")]);
      const areaColor = this.theme.areas?.[area.key] || area.color;
      g.addNode(id, {
        x,
        y: -y,
        num: r[col("num")],
        title: r[col("title")],
        year: r[col("year")],
        status: r[col("status")],
        area: area.key,
        baseColor: areaColor,
        obsolete: this.obsoletedIn.has(id),
        label: `RFC ${r[col("num")]} ${shortTitle(r[col("title")])}`,
        size: 1,
        color: areaColor,
      });
    }
    const addEdge = (a, b, kind) => {
      if (a === b || !g.hasNode(a) || !g.hasNode(b)) return;
      if (!g.hasEdge(a, b)) g.addEdge(a, b, { kind, size: 0.4, color: this.theme.dimEdge });
    };
    for (const [a, b] of graphData.edges.OBSOLETES) addEdge(a, b, "obsoletes");
    for (const [a, b] of graphData.edges.UPDATES) addEdge(a, b, "updates");
    for (const [a, b, isSeries] of graphData.edges.REFERENCES_NORMATIVE) {
      const targets = isSeries ? members.get(b) || [] : [b];
      for (const t of targets) {
        if (t === a) continue;
        indeg.set(t, (indeg.get(t) || 0) + 1);
        addEdge(a, t, "cites");
      }
    }
    g.forEachNode((id, a) => {
      const n = indeg.get(id) || 0;
      g.setNodeAttribute(id, "dependents", n);
      g.setNodeAttribute(id, "size", Math.min(2 + Math.sqrt(n) * 0.9, 16) * (a.obsolete ? 0.8 : 1));
    });

    this.sigma = new Sigma(g, container, {
      settings: {
        hideEdgesOnMove: true,
        labelDensity: 0.6,
        labelGridCellSize: 90,
        labelRenderedSizeThreshold: 9,
        zoomDuration: 250,
        minCameraRatio: 0.03,
        maxCameraRatio: 2.5,
        stagePadding: 24,
        allowInvalidContainer: true, // created while hidden; resized when the map is shown
      },
      nodeReducer: (id, data, attrs) => this.nodeLook(id, data, attrs),
      edgeReducer: (id, data, attrs) => this.edgeLook(id, data, attrs),
    });

    this.sigma.on("enterNode", ({ node }) => {
      this.hovered = node;
      this.onHover(node);
      this.sigma.refresh({ skipIndexation: true });
    });
    this.sigma.on("leaveNode", () => {
      this.hovered = null;
      this.onHover(null);
      this.sigma.refresh({ skipIndexation: true });
    });
    this.sigma.on("clickNode", ({ node }) => this.onSelect(node));
    this.sigma.on("clickStage", () => this.onSelect(null));
  }

  // ---- drawing ----
  visibleInTime(attrs) {
    return this.year == null || attrs.year <= this.year;
  }
  obsoleteNow(id, attrs) {
    if (this.year == null) return attrs.obsolete;
    const y = this.obsoletedIn.get(id);
    return y != null && y <= this.year;
  }

  nodeLook(id, data, attrs) {
    const T = this.theme;
    const out = { labelColor: T.label, label: data.label };
    if (!this.visibleInTime(attrs)) return { ...out, visibility: "hidden", labelVisibility: "hidden" };
    const old = this.obsoleteNow(id, attrs);
    let color = old ? hexToRgba(attrs.baseColor, 0.28) : attrs.baseColor;
    let size = data.size;
    if (this.year != null && attrs.year === this.year) {
      color = T.justPublished; // just published this year
      size = data.size * 1.6;
    }
    if (this.areaFilter && attrs.area !== this.areaFilter) {
      color = T.dim;
      out.labelVisibility = "hidden";
    }

    if (this.lens) {
      const w = this.lens.weights.get(id);
      if (w != null) {
        color = this.lens.color;
        size = 2.5 + 11 * Math.sqrt(w / this.lens.max);
        out.zIndex = 2;
      } else if (this.lens.sources.has(id)) {
        color = hexToRgba(this.lens.sourceColor, 0.65);
        size = Math.max(1.6, data.size * 0.7);
        out.labelVisibility = "hidden";
      } else {
        color = T.dim;
        size = Math.max(1, data.size * 0.6);
        out.labelVisibility = "hidden";
      }
    }

    if (this.focus) {
      const role = this.focus.get(id);
      if (role) {
        color = ALL_ROLES.get(role).color;
        size = role === "self" ? Math.max(14, data.size * 1.4) : role === "cited_replaced" ? Math.max(7, data.size * 1.2) : Math.max(4, data.size);
        out.zIndex = role === "self" || role === "cited_replaced" ? 3 : 2;
        const always = this.focusId ? LABELLED.has(role) : this.labelIds?.has(id);
        // Only the key RFCs carry labels when something is highlighted; the rest show theirs on hover.
        out.labelVisibility = always ? "visible" : "hidden";
        if (always && !this.focusId && this.labelText?.[id]) out.label = this.labelText[id];
      } else {
        color = T.dim;
        size = Math.max(1, data.size * 0.5);
        out.labelVisibility = "hidden";
      }
    }

    if (this.hovered === id) {
      out.labelVisibility = "visible";
      out.highlighted = true;
      out.zIndex = 4;
    }
    return { ...out, color, size };
  }

  edgeLook(id, data, attrs) {
    const [a, b] = this.graph.extremities(id);
    if (this.year != null) {
      const ya = this.graph.getNodeAttribute(a, "year"), yb = this.graph.getNodeAttribute(b, "year");
      if (ya > this.year || yb > this.year) return { visibility: "hidden" };
    }
    if (this.focus) {
      const ra = this.focus.get(a), rb = this.focus.get(b);
      if (ra && rb && (ra === "self" || rb === "self" || attrs.kind === "obsoletes")) {
        const other = ra === "self" ? rb : ra;
        const role = ALL_ROLES.get(attrs.kind === "obsoletes" && !this.focusId ? "replacement" : other) || ROLES[0];
        const alpha = other === "dependents" ? 0.22 : other === "depends_on" ? 0.35 : 0.6;
        return { color: hexToRgba(role.color, alpha), size: attrs.kind === "obsoletes" ? 1.6 : 0.8, zIndex: 1 };
      }
      return { visibility: "hidden" };
    }
    if (this.hovered && (a === this.hovered || b === this.hovered)) {
      return { color: this.theme.hoverEdge, size: 0.8 };
    }
    // Overview: only replacement lines, faintly; citations appear on hover and focus.
    if (!this.lens && attrs.kind === "obsoletes") return { color: this.theme.overviewEdge, size: 0.6 };
    return { visibility: "hidden" };
  }

  refresh() {
    this.sigma.refresh({ skipIndexation: true });
  }

  setTheme(theme) {
    this.theme = { ...DARK_THEME, ...theme };
    this.graph.forEachNode((id, a) => {
      const area = AREAS.find((x) => x.key === a.area);
      this.graph.setNodeAttribute(id, "baseColor", this.theme.areas?.[a.area] || area.color);
    });
    this.refresh();
  }

  // Release the WebGL context and listeners, for hosts that remove the map.
  destroy() {
    this.sigma.kill();
  }

  // ---- controls ----
  setFocus(id, result) {
    this.focusId = id;
    this.labelIds = null;
    if (!id) {
      this.focus = null;
      this.refresh();
      return;
    }
    const roles = new Map();
    const put = (ids, role) => ids.forEach((x) => roles.has(x) || roles.set(x, role));
    roles.set(id, "self");
    if (result) {
      put(result.replaced_by, "replaced_by");
      put(result.chains.flat().filter((x) => x !== id), "family");
      put(result.family, "family");
      put(result.read_with, "read_with");
      put(result.cites_obsolete, "cites_obsolete");
      put(result.dropped, "dropped");
      put(result.depends_on, "depends_on");
      put(result.dependents, "dependents");
    } else {
      put(this.graph.neighbors(id), "depends_on"); // before Relate is ready: plain neighbours
    }
    this.focus = roles;
    this.refresh();
  }

  // A project's constellation: roles computed by the caller from a spec drift report.
  // labelIds: the few nodes whose labels are always drawn; the rest only where there is room.
  setRoles(roles, { labelIds = [], labelText = {} } = {}) {
    this.focusId = null;
    this.focus = roles;
    this.labelIds = new Set(labelIds);
    this.labelText = labelText;
    this.refresh();
  }

  // Camera to the bounding box of a set of nodes.
  fitTo(ids) {
    const pts = ids.map((id) => this.sigma.getNodeDisplayData(id)).filter(Boolean);
    if (!pts.length) return;
    // Central 80% on each axis, so a few far-away RFCs do not shrink the whole view.
    const q = (v, f) => v.sort((a, b) => a - b)[Math.min(v.length - 1, Math.max(0, Math.round(f * (v.length - 1))))];
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const [x0, x1, y0, y1] = [q(xs, 0.1), q(xs, 0.9), q(ys, 0.1), q(ys, 0.9)];
    const ratio = Math.min(1.1, Math.max(0.08, Math.max(x1 - x0, y1 - y0) * 1.5));
    this.flownTo = null;
    this.sigma.getCamera().animate({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, ratio }, { duration: 700 }).then(() => this.refresh());
  }

  setLens(data, color, sourceColor) {
    if (!data) {
      this.lens = null;
    } else {
      const weights = new Map(data.targets);
      this.lens = {
        weights,
        sources: new Set(data.sources),
        max: Math.max(1, ...weights.values()),
        color,
        sourceColor: sourceColor || color,
      };
    }
    this.refresh();
  }

  setAreaFilter(key) {
    this.areaFilter = this.areaFilter === key ? null : key;
    this.refresh();
    return this.areaFilter;
  }

  setYear(y) {
    this.year = y;
    this.refresh();
  }

  counts(y) {
    let published = 0, current = 0;
    this.graph.forEachNode((id, a) => {
      if (a.year <= y) {
        published++;
        const o = this.obsoletedIn.get(id);
        if (o == null || o > y) current++;
      }
    });
    return { published, current };
  }

  // Edges are hidden while the camera moves; redraw once a flight ends, and never start a
  // second flight to the same place (an interrupted animation left edges undrawn).
  flyTo(id, ratio = 0.22) {
    if (this.flownTo === id) return;
    const d = this.sigma.getNodeDisplayData(id);
    if (!d) return;
    this.flownTo = id;
    this.sigma.getCamera().animate({ x: d.x, y: d.y, ratio }, { duration: 700 }).then(() => this.refresh());
  }

  reset() {
    this.flownTo = null;
    this.sigma.getCamera().animate({ x: 0.5, y: 0.5, ratio: 1, angle: 0 }, { duration: 600 }).then(() => this.refresh());
  }
}
