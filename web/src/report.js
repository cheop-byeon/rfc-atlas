// Turn mentions + the graph's verdicts into a spec drift report (same shape as rfc_atlas/scan.py),
// and render it. Shared by the Scan page and the "Spec drift in the wild" findings.

export function buildReport(found, rows, read) {
  const known = new Set(rows.map((r) => r.id));
  const rfcs = rows.map((r) => {
    const mentions = found.get(r.id);
    const verdict = r.obsolete ? "replaced" : r.live_updates ? "current, with updates" : "current";
    return { ...r, mentions, files: new Set(mentions.map((m) => m.path)).size, verdict };
  });
  rfcs.sort((a, b) => Number(a.obsolete === false) - Number(b.obsolete === false) || b.files - a.files || a.num - b.num);
  const replaced = rfcs.filter((r) => r.obsolete);
  return {
    summary: {
      cited: rfcs.length,
      replaced: replaced.length,
      current_with_updates: rfcs.filter((r) => r.verdict === "current, with updates").length,
      current: rfcs.filter((r) => r.verdict === "current").length,
      files_citing: new Set(rfcs.flatMap((r) => r.mentions.map((m) => m.path))).size,
      files_read: read,
      replaced_share: rfcs.length ? Math.round((1000 * replaced.length) / rfcs.length) / 1000 : 0,
    },
    rfcs,
    not_rfcs: [...found.keys()].filter((id) => !known.has(id)).sort((a, b) => a.slice(3) - b.slice(3)),
  };
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const n = (id) => String(id).replace(/^RFC/, "");
const rfcLink = (id, cls = "") => `<a class="rfc ${cls}" href="#/map/${n(id)}">RFC ${n(id)}</a>`;

function mentionList(r, sourceUrl) {
  const shown = r.mentions.slice(0, 6);
  const link = (m) =>
    sourceUrl ? `<a href="${esc(sourceUrl(m))}" target="_blank" rel="noopener">${esc(m.path)}:${m.line}</a>` : `${esc(m.path)}:${m.line}`;
  return `<ul class="mentions">${shown.map((m) => `<li><span class="where">${link(m)}</span><code>${esc(m.text)}</code></li>`).join("")}${
    r.mentions.length > shown.length ? `<li class="more">… ${r.mentions.length - shown.length} more mentions</li>` : ""
  }</ul>`;
}

export function renderReport(report, { name, sourceUrl, mapHref = "#/map/scan" } = {}) {
  const s = report.summary;
  if (!s.cited) {
    return `<p class="lead">Read ${s.files_read.toLocaleString()} files from ${esc(name)}: no RFC is mentioned.</p>`;
  }
  const replaced = report.rfcs.filter((r) => r.obsolete);
  const withUpdates = report.rfcs.filter((r) => r.verdict === "current, with updates");
  const current = report.rfcs.filter((r) => r.verdict === "current");
  const pct = Math.round(s.replaced_share * 100);

  let html = `<div class="drift-head">
      <div class="big">${pct}%</div>
      <div><p class="lead"><strong>${s.replaced} of the ${s.cited} RFCs</strong> that ${esc(name)} mentions have been replaced by newer RFCs.</p>
      <p class="meta">${s.files_read > 1 ? `${s.files_citing.toLocaleString()} of ${s.files_read.toLocaleString()} files mention an RFC.` : ""}
        ${s.current_with_updates} more are still current but have later updates; ${s.current} are current as they stand.</p>
      <p><a class="button" href="${mapHref}">See it on the map →</a></p></div>
    </div>
    <div class="bar3" role="img" aria-label="${s.replaced} replaced, ${s.current_with_updates} current with updates, ${s.current} current">
      <span class="r" style="flex:${s.replaced}"></span><span class="u" style="flex:${s.current_with_updates}"></span><span class="c" style="flex:${s.current}"></span>
    </div>
    <div class="legend"><span><i class="r"></i>replaced ${s.replaced}</span><span><i class="u"></i>current, with later updates ${s.current_with_updates}</span><span><i class="c"></i>current ${s.current}</span></div>`;

  html += `<h2>Replaced · ${replaced.length}</h2>
    <p class="meta">The code points to these RFCs, but newer RFCs replaced them. Sometimes that is deliberate (an old format must still be read); often the pointer has simply not moved on.</p>
    <div class="drift-list">${replaced
      .map(
        (r) => `<details class="drift-item"><summary>
          <span class="from">${rfcLink(r.id, "obsolete")} <span class="t">${esc(r.title)}</span> <span class="meta">${r.year}</span></span>
          <span class="arrow">→</span>
          <span class="to">${r.replaced_by.length ? r.replaced_by.map((c) => `${rfcLink(c.id)} <span class="meta">${c.year}</span>`).join(", ") : '<span class="meta">no replacement</span>'}</span>
          <span class="files">${r.changed_by?.length ? '<span class="also-tag" title="Also changed by a current RFC">+</span>' : ""}${r.files} file${r.files === 1 ? "" : "s"}</span></summary>
          ${r.replaced_by.length ? `<p class="chain">${r.replaced_by.map((c) => c.via.map(n).join(" → ")).join("<br>")}</p>` : ""}
          ${r.changed_by?.length ? `<p class="also">Also changed by ${r.changed_by.map((x) => rfcLink(x)).join(", ")}, which ${r.changed_by.length === 1 ? "is" : "are"} still current. Check ${r.changed_by.length === 1 ? "it" : "them"} too: the replacement is not always the whole story.</p>` : ""}
          ${mentionList(r, sourceUrl)}
        </details>`,
      )
      .join("")}</div>`;

  if (withUpdates.length) {
    html += `<h2>Current, with later updates · ${withUpdates.length}</h2>
      <p class="meta">Still the right RFC, but later RFCs change parts of it. Worth checking the code knows about them.</p>
      <div class="drift-list">${withUpdates
        .map(
          (r) => `<details class="drift-item"><summary>
            <span class="from">${rfcLink(r.id)} <span class="t">${esc(r.title)}</span> <span class="meta">${r.year}</span></span>
            <span class="arrow">+</span>
            <span class="to"><a href="#/spec/${r.num}">${r.live_updates} live update${r.live_updates === 1 ? "" : "s"}</a></span>
            <span class="files">${r.files} file${r.files === 1 ? "" : "s"}</span></summary>${mentionList(r, sourceUrl)}</details>`,
        )
        .join("")}</div>`;
  }
  if (current.length) {
    html += `<h2>Current · ${current.length}</h2><p class="current-list">${current.map((r) => rfcLink(r.id)).join(" ")}</p>`;
  }
  return html;
}
