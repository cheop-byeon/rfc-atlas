// The map screen: the sigma canvas plus its overlays (key, lenses, focus panel,
// time-lapse). Highlights come from Relate queries in the worker.
import { AREAS, AtlasMap, ROLES, SCAN_ROLES } from "./map.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (n) => n.toLocaleString();

const LENSES = [
  {
    key: "cited-obsolete",
    name: "Obsolete, still cited",
    note: "Obsolete RFCs that live RFCs still depend on. Size = how many cite them; small dots = the citing RFCs.",
    color: "#fb923c",
    source: "#fde68a",
  },
  {
    key: "downrefs",
    name: "Downrefs outside the registry",
    note: "Lower-maturity documents cited normatively without a recorded downref approval. Size = how often.",
    color: "#f472b6",
    source: "#fbcfe8",
  },
  {
    key: "most-depended",
    name: "Foundations",
    note: "RFCs that 40 or more live RFCs depend on normatively. Size = how many.",
    color: "#facc15",
  },
  {
    key: "cycles",
    name: "Mutual dependencies",
    note: "RFCs that depend on another RFC which depends on them in turn.",
    color: "#38bdf8",
  },
];

export function createMapView({ root, graphData, layout, call, isReady, getScan, driftIndex }) {
  root.innerHTML = `
    <div class="stage" id="stage"></div>
    <aside class="panel left">
      <a class="panel-sec drift-callout" id="drift-callout" href="#/drift" hidden></a>
      <div class="panel-sec">
        <div class="kicker">Every RFC, by what it depends on</div>
        <p class="small">${fmt(graphData.rfcs.length)} RFCs. Close together = same working group, or they replace, update or cite each other. Size = how many RFCs depend on it. The outer ring: RFCs with no recorded links.</p>
      </div>
      <div class="panel-sec"><div class="kicker">IETF area</div><ul class="key" id="key"></ul></div>
      <div class="panel-sec"><div class="kicker">Lenses <span class="by">answered by Relate</span></div><div class="lenses" id="lenses"></div>
        <p class="small lens-note" id="lens-note"></p></div>
      <div class="panel-sec"><div class="kicker">Try</div>
        <div class="try"><a href="#/map/2616">HTTP/1.1 (2616): what replaced it?</a><a href="#/map/1035">DNS (1035): what to read with it?</a><a href="#/map/3986">URIs (3986): who depends on it?</a><a href="#/map/5246">TLS 1.2 (5246): still cited?</a></div></div>
      <div class="panel-sec small muted">Click an RFC to light up what replaced it, what to read with it and what it depends on. Press ▶ below to watch 57 years of RFCs appear.</div>
    </aside>
    <aside class="panel right" id="focus" hidden></aside>
    <div class="timebar" id="timebar">
      <button id="play" class="play" aria-label="Play the time-lapse">▶</button>
      <input id="year" type="range" min="1969" max="2026" step="1" value="2026" aria-label="Year">
      <span class="timebar-label" id="year-label">All years</span>
    </div>
    <div class="year-big" id="year-big" hidden></div>
    <div class="pill" id="pill">Relate is building the graph…</div>
    <button class="reset" id="reset" title="Back to the whole map">⤢</button>`;

  const $ = (id) => root.querySelector(`#${id}`);
  const years = graphData.rfcs.map((r) => r[graphData.fields.indexOf("year")]);
  const maxYear = Math.max(...years);
  const yearInput = $("year");
  yearInput.max = maxYear;
  yearInput.value = maxYear;

  // The spec drift headline, from the published findings.
  driftIndex?.then((findings) => {
    if (!findings?.length) return;
    const el = $("drift-callout");
    el.innerHTML = `<div class="kicker">Spec drift</div>
      <div class="dc-line">Widely used software still points to RFCs that were replaced:</div>
      <div class="dc-stats">${findings
        .map((f) => `<span><b>${Math.round(f.summary.replaced_share * 100)}%</b> ${esc(f.name.replace(/ standard library| and libcurl/, ""))}</span>`)
        .join("")}</div>
      <div class="dc-go">See which, and check your own code →</div>`;
    el.hidden = false;
  });

  let map = null;
  let lensKey = null;
  let focusId = null;
  let pendingFocus = null;

  // ---- key ----
  const areaCounts = new Map();
  map = new AtlasMap($("stage"), graphData, layout, {
    onSelect: (id) => (id ? (location.hash = `#/map/${id.slice(3)}`) : (location.hash = "#/map")),
  });
  map.graph.forEachNode((id, a) => areaCounts.set(a.area, (areaCounts.get(a.area) || 0) + 1));
  $("key").innerHTML = AREAS.map(
    (a) => `<li><button data-area="${a.key}"><span class="dot" style="background:${a.color}"></span>${esc(a.name)}<span class="n">${fmt(areaCounts.get(a.key) || 0)}</span></button></li>`,
  ).join("");
  $("key").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-area]");
    if (!b) return;
    const on = map.setAreaFilter(b.dataset.area);
    for (const x of $("key").querySelectorAll("button")) x.classList.toggle("on", x.dataset.area === on);
    root.classList.toggle("filtered", !!on);
  });

  // ---- lenses ----
  $("lenses").innerHTML = LENSES.map((l) => `<button data-lens="${l.key}" disabled><span class="dot" style="background:${l.color}"></span>${esc(l.name)}<span class="n"></span></button>`).join("");
  $("lenses").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-lens]");
    if (!b || b.disabled) return;
    await setLens(lensKey === b.dataset.lens ? null : b.dataset.lens);
  });
  async function setLens(key) {
    lensKey = key;
    for (const x of $("lenses").querySelectorAll("button")) x.classList.toggle("on", x.dataset.lens === key);
    if (!key) {
      map.setLens(null);
      $("lens-note").textContent = "";
      return;
    }
    if (focusId) location.hash = "#/map";
    const l = LENSES.find((x) => x.key === key);
    const data = await call("lens", key);
    if (lensKey !== key) return;
    map.setLens(data, l.color, l.source);
    const total = data.targets.reduce((s, [, n]) => s + n, 0);
    $("lens-note").innerHTML = `${esc(l.note)} <b>${fmt(data.targets.length)}</b> RFCs${data.sources.length ? `, ${fmt(total)} citations from ${fmt(data.sources.length)} RFCs` : ""}.`;
  }

  // ---- focus ----
  async function focus(id) {
    const previous = focusId; // an RFC id, "scan" (a project's constellation), or null
    focusId = id;
    const panel = $("focus");
    if (!id) {
      map.setFocus(null);
      panel.hidden = true;
      if (previous) map.reset();
      return;
    }
    if (!map.graph.hasNode(id)) return;
    if (lensKey) await setLens(null);
    const a = map.graph.getNodeAttributes(id);
    map.flyTo(id);
    if (!isReady()) {
      map.setFocus(id, null);
      renderPanel(id, a, null);
      pendingFocus = id;
      return;
    }
    const r = await call("focus", id);
    if (focusId !== id) return;
    map.setFocus(id, r);
    renderPanel(id, a, r);
  }

  function renderPanel(id, a, r) {
    const panel = $("focus");
    panel.hidden = false;
    const n = a.num;
    const status = (a.status || "").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    let html = `<button class="close" id="close" aria-label="Close">×</button>
      <div class="kicker">RFC ${n} · ${a.year}</div>
      <h2>${esc(a.title)}</h2>
      <div class="chips"><span class="tag">${esc(status)}</span>${a.obsolete ? '<span class="tag bad">Obsolete</span>' : '<span class="tag good">Current</span>'}</div>`;
    if (!r) {
      html += `<p class="small muted">Relate is still building the graph; the full picture appears in a moment.</p>`;
    } else {
      if (r.replaced_by.length) {
        html += `<div class="callout">Replaced by ${r.replaced_by.map((x) => `<a href="#/map/${x.slice(3)}">RFC ${x.slice(3)}</a>`).join(", ")}
          <div class="chains">${r.chains.map((c) => c.map((x) => x.slice(3)).join(" → ")).join("<br>")}</div></div>`;
      }
      const counts = {
        self: 1,
        replaced_by: r.replaced_by.length,
        family: r.family.length,
        read_with: r.read_with.length,
        cites_obsolete: r.cites_obsolete.length,
        dropped: r.dropped.length,
        depends_on: r.depends_on.length,
        dependents: r.dependents.length,
      };
      html += `<ul class="roles">${ROLES.filter((x) => x.key !== "self" && counts[x.key])
        .map((x) => `<li><span class="dot" style="background:${x.color}"></span>${esc(x.name)}<span class="n">${fmt(counts[x.key])}</span></li>`)
        .join("")}</ul>`;
      if (!Object.entries(counts).some(([k, v]) => k !== "self" && v)) html += `<p class="small muted">No recorded relationships.</p>`;
      if (r.downrefs.length) html += `<p class="small warn">${r.downrefs.length} downref${r.downrefs.length > 1 ? "s" : ""} outside the registry.</p>`;
    }
    html += `<div class="go">
        <a href="#/spec/${n}">What to read with it →</a>
        <a href="#/lineage/${n}">How it evolved →</a>
        <a href="#/health/${n}">What looks off →</a>
        <a href="https://www.rfc-editor.org/rfc/rfc${n}" target="_blank" rel="noopener">Read RFC ${n} ↗</a>
      </div>`;
    panel.innerHTML = html;
    panel.querySelector("#close").onclick = () => (location.hash = "#/map");
  }

  // ---- a scanned project's constellation ----
  function showScan() {
    focusId = "scan";
    const scan = getScan?.();
    const panel = $("focus");
    panel.hidden = false;
    if (lensKey) setLens(null);
    if (!scan) {
      map.setFocus(null);
      panel.innerHTML = `<button class="close" id="close" aria-label="Close">×</button><div class="kicker">Spec drift</div>
        <h2>No project scanned yet</h2><p class="small">Scan a folder on the <a href="#/scan">Scan</a> page, or open a finding from <a href="#/drift">Spec drift in the wild</a>.</p>`;
      panel.querySelector("#close").onclick = () => (location.hash = "#/map");
      return;
    }
    const { name, report } = scan;
    const roles = new Map();
    const put = (id, role) => map.graph.hasNode(id) && !roles.has(id) && roles.set(id, role);
    for (const r of report.rfcs) put(r.id, r.obsolete ? "cited_replaced" : r.live_updates ? "cited_updates" : "cited_current");
    for (const r of report.rfcs) for (const c of r.replaced_by) put(c.id, "replacement");
    for (const r of report.rfcs) for (const c of r.replaced_by) for (const v of c.via.slice(1, -1)) put(v, "chain");
    // Label only the most-cited replaced RFCs, with where each went: "RFC 822 → 5322".
    const topReplaced = report.rfcs.filter((r) => r.obsolete).slice(0, 5);
    const labelIds = topReplaced.map((r) => r.id);
    const labelText = Object.fromEntries(
      topReplaced.map((r) => [r.id, `RFC ${r.num} → ${r.replaced_by.map((c) => c.id.slice(3)).join(", ") || "?"}`]),
    );
    map.setRoles(roles, { labelIds, labelText });
    map.fitTo([...roles.keys()]);

    const counts = {};
    for (const role of roles.values()) counts[role] = (counts[role] || 0) + 1;
    const s = report.summary;
    const top = report.rfcs.filter((r) => r.obsolete).slice(0, 8);
    panel.innerHTML = `<button class="close" id="close" aria-label="Close">×</button>
      <div class="kicker">Spec drift · ${esc(name)}</div>
      <h2>${s.replaced} of ${s.cited} cited RFCs have been replaced</h2>
      <ul class="roles">${SCAN_ROLES.filter((x) => counts[x.key])
        .map((x) => `<li><span class="dot" style="background:${x.color}"></span>${esc(x.name)}<span class="n">${fmt(counts[x.key])}</span></li>`)
        .join("")}</ul>
      <div class="kicker" style="margin-top:12px">Most cited, replaced</div>
      <ul class="moves">${top
        .map((r) => `<li><a href="#/map/${r.num}" class="old">${r.num}</a> → ${r.replaced_by.map((c) => `<a href="#/map/${c.id.slice(3)}">${c.id.slice(3)}</a>`).join(", ") || "—"}<span class="n">${r.files} file${r.files === 1 ? "" : "s"}</span></li>`)
        .join("")}</ul>
      <div class="go"><a href="${esc(scan.back || "#/scan")}">The full report →</a></div>`;
    panel.querySelector("#close").onclick = () => (location.hash = "#/map");
  }

  // ---- time-lapse ----
  let playing = null;
  function showYear(y) {
    const all = y >= maxYear && !playing;
    map.setYear(all ? null : y);
    yearInput.value = y;
    const c = map.counts(y);
    $("year-label").textContent = all ? "All years" : `${y}`;
    const big = $("year-big");
    big.hidden = all;
    big.innerHTML = `<div class="y">${y}</div><div class="c">${fmt(c.published)} RFCs published · ${fmt(c.current)} still current</div>`;
  }
  yearInput.addEventListener("input", () => {
    stop();
    showYear(Number(yearInput.value));
  });
  function stop() {
    if (playing) clearInterval(playing);
    playing = null;
    $("play").textContent = "▶";
    root.classList.remove("playing");
  }
  $("play").addEventListener("click", () => {
    if (playing) {
      stop();
      showYear(Number(yearInput.value));
      return;
    }
    if (focusId) location.hash = "#/map";
    if (lensKey) setLens(null);
    map.reset();
    let y = Number(yearInput.value) >= maxYear ? 1969 : Number(yearInput.value);
    $("play").textContent = "❚❚";
    root.classList.add("playing");
    playing = setInterval(() => {
      showYear(y);
      if (y >= maxYear) {
        stop();
        setTimeout(() => showYear(maxYear), 1800);
        return;
      }
      y++;
    }, Number(root.dataset.yearMs) || 340); // the tour sets a faster pace
    showYear(y);
  });

  $("reset").addEventListener("click", () => {
    location.hash = "#/map";
    map.reset();
  });

  return {
    map,
    show(n) {
      root.hidden = false;
      map.sigma.resize();
      map.refresh();
      if (n === "scan") return showScan();
      const id = n ? `RFC${n}` : null;
      if (id !== focusId) focus(id);
    },
    hide() {
      stop();
      root.hidden = true;
    },
    step(label) {
      $("pill").textContent = `Relate: ${label}…`;
    },
    ready(ms) {
      $("pill").innerHTML = `Relate derived the graph in this tab in ${(ms / 1000).toFixed(1)} s`;
      $("pill").classList.add("done");
      for (const b of $("lenses").querySelectorAll("button")) b.disabled = false;
      if (pendingFocus && pendingFocus === focusId) focus(pendingFocus);
      pendingFocus = null;
    },
    has: (id) => map.graph.hasNode(id),
  };
}
