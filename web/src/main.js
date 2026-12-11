import { lineageSvg } from "./lineage.js";

const main = document.getElementById("main");
const foot = document.getElementById("foot");
const input = document.getElementById("q");
const suggest = document.getElementById("suggest");

// ---------- worker plumbing ----------
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
const pending = new Map();
let nextId = 0;
let ready = false;
const call = (method, ...args) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, method, args });
  });

const steps = [];
worker.onmessage = ({ data }) => {
  if (data.type === "step") {
    steps.push({ label: data.label, at: performance.now() });
    renderLoading();
  } else if (data.type === "ready") {
    ready = true;
    input.disabled = false;
    renderFoot(data);
    route();
  } else if (data.type === "failed") {
    main.innerHTML = `<div class="loading"><h1>Could not start</h1><p class="lead">${esc(data.error)}</p></div>`;
  } else if (data.type === "result") {
    const p = pending.get(data.id);
    pending.delete(data.id);
    data.error ? p.reject(new Error(data.error)) : p.resolve(data.result);
  }
};
worker.postMessage({ type: "start", base: new URL(import.meta.env.BASE_URL, location.href).href });

// ---------- helpers ----------
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
const STATUS = {
  "INTERNET STANDARD": ["is", "Internet Standard"],
  "DRAFT STANDARD": ["ds", "Draft Standard"],
  "PROPOSED STANDARD": ["ps", "Proposed Standard"],
  "BEST CURRENT PRACTICE": ["bcp", "Best Current Practice"],
  INFORMATIONAL: ["inf", "Informational"],
  EXPERIMENTAL: ["exp", "Experimental"],
  HISTORIC: ["hist", "Historic"],
  UNKNOWN: ["inf", "Status unknown"],
};
const chip = (status) => {
  const [cls, label] = STATUS[status] || ["inf", status || "—"];
  return `<span class="chip ${cls}">${esc(label)}</span>`;
};
const num = (id) => String(id).replace(/^RFC/, "");
let view = "spec";
const link = (d, v = view) => {
  const id = typeof d === "string" ? d : d.id;
  const obs = typeof d === "object" && d.obsolete ? " obsolete" : "";
  const title = typeof d === "object" ? ` title="${esc(d.title)}${d.obsolete ? " (obsolete)" : ""}"` : "";
  return `<a class="rfc${obs}" href="#/${v}/${num(id)}"${title}>RFC ${num(id)}</a>`;
};
const chain = (ids) => ids.map((i) => link(i)).join('<span class="arrow">→</span>');
const editorUrl = (d) => `https://www.rfc-editor.org/rfc/${d.id.toLowerCase()}`;
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function row(d, side = "") {
  return `<li>${link(d)}<span class="title">${esc(d.title)} <span class="meta">${d.year}</span></span><span class="side">${side || chip(d.status)}</span></li>`;
}

function seeAlso(d, here) {
  const n = d.num ?? num(d.id);
  const views = { spec: "What to read with it", lineage: "How it evolved", health: "What looks off" };
  const links = Object.entries(views)
    .filter(([v]) => v !== here)
    .map(([v, label]) => `<a href="#/${v}/${n}">${label}</a>`);
  return `<p class="meta" style="margin-top:28px">RFC ${n}: ${links.join(" · ")}</p>`;
}

function head(d, lead) {
  return `<div class="head">
    <div class="line"><span class="rfc">RFC ${d.num ?? num(d.id)}</span>${chip(d.status)}${d.obsolete ? '<span class="chip obs">Obsolete</span>' : ""}
      <span class="meta">${d.year}${d.wg && d.wg !== "NON WORKING GROUP" ? ` · ${esc(d.wg)} working group` : ""} · <a href="${editorUrl(d)}" target="_blank" rel="noopener">read it ↗</a></span></div>
    <h1>${esc(d.title)}</h1>
    ${lead ? `<p class="lead">${lead}</p>` : ""}
  </div>`;
}

// ---------- loading + footer ----------
function renderLoading() {
  const items = steps
    .map((s, i) => {
      const next = steps[i + 1];
      const ms = next ? `${Math.round(next.at - s.at)} ms` : "";
      return `<li class="${next ? "done" : "now"}"><span>${esc(s.label)}</span><span class="ms">${ms}</span></li>`;
    })
    .join("");
  main.innerHTML = `<div class="loading">
    <h1>Building the RFC graph</h1>
    <p class="lead">Relate, compiled to WebAssembly, is loading 9,880 RFCs and their relationships into this tab, then deriving what replaced what, what to read together, and what looks wrong.</p>
    <ul class="steps">${items}</ul></div>`;
}

function renderFoot({ ms, stats }) {
  const by = Object.fromEntries(stats.map((s) => [s.tier, s.n]));
  foot.innerHTML = `Computed in this tab by <a href="https://relatedb.ai" target="_blank" rel="noopener">Relate</a> (WebAssembly):
    ${(by.declared || 0).toLocaleString()} declared and ${(by.derived || 0).toLocaleString()} derived relationships in ${(ms / 1000).toFixed(1)} s.
    Data: <a href="https://www.rfc-editor.org/rfc-index.xml" target="_blank" rel="noopener">RFC Editor index</a> and
    <a href="https://datatracker.ietf.org/" target="_blank" rel="noopener">IETF datatracker</a> references.`;
}

// ---------- views ----------
function landing() {
  main.innerHTML = `<div class="head"><h1>How RFCs replace, update and depend on each other</h1>
    <p class="lead">Pick an RFC by number or title. Each view answers one question about it, with the chain of RFCs that proves the answer.</p></div>
    <div class="examples">
      <a class="card" href="#/spec/2616"><div class="q">What replaced HTTP/1.1 (RFC 2616)?</div><div class="meta">Spec in effect: three RFCs, each with its chain</div></a>
      <a class="card" href="#/spec/1035"><div class="q">What do I read with DNS (RFC 1035)?</div><div class="meta">Spec in effect: live updates, and the ones that no longer apply</div></a>
      <a class="card" href="#/lineage/2616"><div class="q">How did HTTP/1.1 evolve?</div><div class="meta">Lineage: split into six RFCs in 2014, merged into three in 2022</div></a>
      <a class="card" href="#/lineage/2246"><div class="q">How did TLS evolve?</div><div class="meta">Lineage: from TLS 1.0 to today</div></a>
      <a class="card" href="#/health"><div class="q">Which obsolete RFCs are still cited?</div><div class="meta">Health: across all RFCs</div></a>
      <a class="card" href="#/health/9110"><div class="q">What looks off in HTTP Semantics (RFC 9110)?</div><div class="meta">Health: obsolete citations and downrefs</div></a>
    </div>`;
}

function notFound(text) {
  main.innerHTML = `<div class="head"><h1>No RFC ${esc(text)} in the index</h1><p class="lead">Try another number, or search by title words.</p></div>`;
}

function pickRfc(v) {
  main.innerHTML = `<div class="head"><h1>${{ spec: "Spec in effect", lineage: "Lineage" }[v]}</h1>
    <p class="lead">Find an RFC with the search box above, or start from an example on the <a href="#/">front page</a>.</p></div>`;
  input.focus();
}

async function specView(n) {
  const r = await call("spec", `RFC${n}`);
  if (!r) return notFound(n);
  let html = "";
  if (!r.current) {
    html += head(r.rfc);
    html += `<div class="notice"><strong>RFC ${r.rfc.num ?? n} is obsolete.</strong> Read ${plural(r.replaced_by.length, "RFC")} instead:
      <ul class="rows" style="margin-top:10px">${r.replaced_by
        .map((x) => `<li>${link(x.doc)}<span class="title">${esc(x.doc.title)}</span><span class="side chain">${chain(x.via)}</span></li>`)
        .join("")}</ul></div>`;
  }
  for (const s of r.specs) {
    const b = s.base;
    html += `<section class="spec">`;
    html += r.current
      ? head(b, `To work from RFC ${num(b.id)} today, read it together with the live RFCs that update it.`)
      : `<h2>Reading RFC ${num(b.id)} today</h2><div class="card base">${link(b)} ${esc(b.title)} ${chip(b.status)}</div>`;
    if (s.read_with.length) {
      html += `<h2>Read with · ${plural(s.read_with.length, "live update")}</h2>`;
      html += `<ul class="rows">${s.read_with.map((u) => row(u.doc)).join("")}</ul>`;
    } else {
      html += `<p class="meta" style="margin-top:10px">No live RFC updates RFC ${num(b.id)}: read it on its own.</p>`;
    }
    if (s.changes.length) {
      html += `<h2>Changes to those updates · ${s.changed}</h2>
        <p class="meta">These RFCs change one of the updates above, not RFC ${num(b.id)} itself: context, not required reading. An RFC that changes several updates is listed under each.</p>`;
      html += s.changes
        .map(
          (g) => `<details class="group"><summary>${link(g.update)} ${esc(g.update.title)}<span class="meta">${plural(g.changes.length, "change")}</span></summary>
          <ul class="rows">${g.changes
            .map((c) => `<li>${link(c.doc)}<span class="title">${esc(c.doc.title)}</span><span class="side chain">${chain(c.via.slice(1))}</span></li>`)
            .join("")}</ul></details>`,
        )
        .join("");
    }
    if (s.dropped.length) {
      html += `<h2>No longer apply · ${s.dropped.length}</h2>
        <p class="meta">These updated RFC ${num(b.id)}, but have since been obsoleted themselves.</p>
        <ul class="rows dropped">${s.dropped
          .map((u) => row(u.doc, u.replaced_by.length ? `replaced by ${u.replaced_by.map((i) => link(i)).join(", ")}` : "no replacement"))
          .join("")}</ul>`;
    }
    html += `</section>`;
  }
  html += seeAlso(r.rfc, "spec");
  main.innerHTML = html;
}

async function lineageView(n) {
  const r = await call("lineage", `RFC${n}`);
  if (!r) return notFound(n);
  const focus = r.nodes.find((d) => d.id === r.id);
  if (r.nodes.length === 1) {
    main.innerHTML = `${head(focus, `RFC ${n} has never obsoleted another RFC, and nothing has obsoleted it.`)}
      ${seeAlso(focus, "lineage")}`;
    return;
  }
  const live = r.nodes.filter((d) => !d.obsolete);
  const span = `${r.nodes[0].year}–${r.nodes.at(-1).year}`;
  main.classList.add("wide");
  main.innerHTML = `<div style="max-width:980px;margin:0 auto">${head(
    focus,
    `${plural(r.nodes.length, "RFC")} connected by "obsoletes", ${span}. ${plural(live.length, "is", "are")} current today: ${live.map((d) => link(d, "spec")).join(", ")}.`,
  )}</div>
    <div class="lineage-wrap">${lineageSvg(r)}</div>
    <div class="legend" style="max-width:980px;margin:10px auto 0"><span><span class="sw live"></span>current</span><span><span class="sw"></span>obsolete</span>
      <span>Arrows run from an RFC to the RFC that replaced it. Click an RFC to see what to read with it.</span></div>
    <div style="max-width:980px;margin:0 auto">${seeAlso(focus, "lineage")}</div>`;
}

async function healthView(n) {
  if (!n) {
    const r = await call("health");
    const max = r.most_cited_obsolete[0]?.n || 1;
    main.innerHTML = `<div class="head"><h1>Health across all RFCs</h1>
      <p class="lead">Findings worth a look, not errors. An RFC may cite an obsolete one on purpose, for example when it deprecates it.</p></div>
      <div class="tiles">
        <div class="card tile"><div class="n">${(r.totals.CITES_OBSOLETE || 0).toLocaleString()}</div><div class="l">normative citations from a live RFC to an obsolete one</div></div>
        <div class="card tile"><div class="n">${r.downrefs_outside_registry.toLocaleString()}</div><div class="l">downrefs to documents not in the downref registry (of ${(r.totals.DOWNREF || 0).toLocaleString()})</div></div>
        <div class="card tile"><div class="n">${(r.totals.REFERENCE_CYCLE || 0).toLocaleString()}</div><div class="l">pairs of RFCs that depend on each other</div></div>
      </div>
      <h2>Obsolete RFCs most cited by live RFCs</h2>
      <ul class="rows bars">${r.most_cited_obsolete
        .map(
          (x) => `<li>${link(x.doc)}<span class="title">${esc(x.doc.title)}<br><span class="meta">replaced by ${x.replaced_by.map((i) => link(i, "spec")).join(", ")}</span></span>
          <span class="bar-cell"><span class="b" style="width:${Math.round((140 * x.n) / max)}px"></span><span class="n">${x.n}</span></span></li>`,
        )
        .join("")}</ul>
      <p class="meta">Bar = live RFCs that depend on it normatively. Click an RFC to see who cites it.</p>`;
    return;
  }
  const r = await call("health", `RFC${n}`);
  if (!r) return notFound(n);
  const d = r.rfc;
  let html = head(d);
  if (r.cited_while_obsolete.length) {
    html += `<h2>Still cited by ${plural(r.cited_while_obsolete.length, "live RFC")} although obsolete</h2>
      <ul class="rows">${r.cited_while_obsolete.slice(0, 40).map((x) => row(x.doc, x.already ? '<span class="meta">already obsolete when cited</span>' : '<span class="meta">replaced later</span>')).join("")}</ul>
      ${r.cited_while_obsolete.length > 40 ? `<p class="meta">… and ${r.cited_while_obsolete.length - 40} more</p>` : ""}`;
  }
  html += `<h2>Depends on ${plural(r.cites_obsolete.length, "obsolete RFC")}</h2>`;
  html += r.cites_obsolete.length
    ? `<ul class="rows">${r.cites_obsolete
        .map((x) => row(x.doc, `${x.already ? "already replaced" : "replaced later"} by ${x.obsoleted_by.map((i) => link(i)).join(", ")}`))
        .join("")}</ul>`
    : `<p class="empty">None.</p>`;
  html += `<h2>Downrefs · ${r.downrefs.length}</h2>
    <p class="meta">Normative references to a document of lower maturity (RFC 3967). The registry lists documents already approved for this (RFC 8067).</p>`;
  html += r.downrefs.length
    ? `<ul class="rows">${r.downrefs.map((x) => row(x.doc, x.in_registry ? '<span class="meta">in registry</span>' : '<span class="chip exp">not in registry</span>')).join("")}</ul>`
    : `<p class="empty">None.</p>`;
  if (r.cycles.length) {
    html += `<h2>Depend on each other · ${r.cycles.length}</h2><ul class="rows">${r.cycles.map((x) => row(x.doc)).join("")}</ul>`;
  }
  html += seeAlso(d, "health").replace("</p>", ` · <a href="#/health">Health across all RFCs</a></p>`);
  main.innerHTML = html;
}

// ---------- routing ----------
async function route() {
  if (!ready) return;
  const [, v = "", n = ""] = location.hash.replace(/^#/, "").split("/");
  view = ["spec", "lineage", "health"].includes(v) ? v : "spec";
  for (const a of document.querySelectorAll("#tabs a")) {
    const on = a.dataset.view === v;
    a.toggleAttribute("aria-current", on);
    if (on) a.setAttribute("aria-current", "page");
    a.href = n && a.dataset.view !== "health" ? `#/${a.dataset.view}/${n}` : n ? `#/health/${n}` : `#/${a.dataset.view}`;
  }
  main.classList.remove("wide");
  window.scrollTo(0, 0);
  try {
    if (!v) return landing();
    if (v === "health") return await healthView(n);
    if (!n) return pickRfc(view);
    if (v === "lineage") return await lineageView(n);
    return await specView(n);
  } catch (e) {
    main.innerHTML = `<div class="head"><h1>Something went wrong</h1><p class="lead">${esc(e.message)}</p></div>`;
  }
}
addEventListener("hashchange", route);

// ---------- search ----------
let results = [];
let active = -1;
let timer;
function showSuggest() {
  suggest.hidden = !results.length;
  suggest.innerHTML = results
    .map(
      (d, i) => `<li role="option" data-i="${i}" aria-selected="${i === active}"><span class="num${d.obsolete ? " rfc obsolete" : ""}">RFC ${d.num}</span><span>${esc(d.title)}</span></li>`,
    )
    .join("");
}
function go(d) {
  const v = view === "health" || view === "lineage" ? view : "spec";
  location.hash = `#/${v}/${d.num}`;
  input.value = "";
  results = [];
  showSuggest();
  input.blur();
}
input.addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    results = input.value.trim() ? await call("search", input.value) : [];
    active = results.length ? 0 : -1;
    showSuggest();
  }, 120);
});
input.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!results.length) return;
    active = (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
    showSuggest();
  } else if (e.key === "Escape") {
    results = [];
    showSuggest();
  }
});
document.getElementById("search").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!results.length && input.value.trim()) results = await call("search", input.value);
  if (results.length) go(results[Math.max(active, 0)]);
});
suggest.addEventListener("mousedown", (e) => {
  const li = e.target.closest("li");
  if (li) go(results[Number(li.dataset.i)]);
});
input.addEventListener("blur", () => setTimeout(() => ((results = []), showSuggest()), 150));

renderLoading();
