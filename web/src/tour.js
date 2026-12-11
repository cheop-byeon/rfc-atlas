// A self-playing tour of the site (#/tour), with captions so it works without sound.
// It only drives the page the way a visitor would: changing the address, clicking the
// same buttons, scrolling. Press Escape to stop.

// Each caption stays up long enough to read: about 2.5 words a second plus a pause
// (see readMs), or longer where a step sets min. Total: under two minutes.
const STEPS = [
  { hash: "#/map", caption: "All 9,880 RFCs as one graph, built by Relate inside this browser tab", min: 7000 },
  { hash: "#/map/2616", caption: "HTTP/1.1 (RFC 2616, 1999) was replaced by RFCs 9110, 9111 and 9112 in 2022. Pink: the 103 live RFCs that still cite it", min: 9500 },
  { hash: "#/map", caption: "", min: 1200 },
  { click: '[data-lens="cited-obsolete"]', caption: "616 obsolete RFCs are still cited by live RFCs, 6,091 times" },
  { click: '[data-lens="cited-obsolete"]', caption: "", min: 300 },
  { hash: "#/drift", caption: "Spec drift: is your code following RFCs that have been replaced?" },
  { scroll: ".findings", caption: "Real projects: nginx 44%, Python 41%, curl 28% of the RFCs they cite were replaced" },
  { hash: "#/drift/python", open: ".drift-item:nth-of-type(2)", scroll: ".drift-item:nth-of-type(2)", caption: "For each replaced RFC: what to read today, and every file and line that still cites the old one" },
  { hash: "#/map/scan", caption: "Python's RFCs on the map: orange = replaced, green = read today instead", min: 8000 },
  { hash: "#/spec/1035", caption: "Any RFC: what to read with DNS (RFC 1035) today" },
  { hash: "#/map", click: "#play", yearMs: 210, caption: "57 years of RFCs: they appear when published and fade when replaced", min: 14000 },
  { end: true, min: 6000 },
];

const readMs = (s) => (s.caption ? 2500 + 400 * s.caption.split(/\s+/).length : 0);

let running = false;

function overlay() {
  let el = document.getElementById("tour-caption");
  if (!el) {
    el = document.createElement("div");
    el.id = "tour-caption";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  return el;
}

function endCard() {
  const el = document.createElement("div");
  el.id = "tour-end";
  el.innerHTML = `<div class="te-title">RFC Atlas</div>
    <div class="te-line">How 9,880 RFCs replace, update and depend on each other, and which ones your code still follows after they were replaced.</div>
    <div class="te-links"><span>cheop-byeon.github.io/rfc-atlas</span><span>github.com/cheop-byeon/rfc-atlas</span></div>
    <div class="te-by">Built with Relate: embedded, in the browser (WebAssembly) and over MCP</div>`;
  document.body.appendChild(el);
  return el;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function startTour({ isReady }) {
  if (running) return;
  running = true;
  const cap = overlay();
  const stop = (e) => {
    if (e.key === "Escape") running = false;
  };
  addEventListener("keydown", stop);
  location.hash = "#/map";
  cap.hidden = true;

  // Wait for the visitor (or whoever is recording) to start it: nothing moves before a click or Space.
  const gate = document.createElement("div");
  gate.id = "tour-start";
  gate.innerHTML = `<div class="ts-title">RFC Atlas · guided tour</div>
    <div class="ts-sub" id="ts-sub">Relate is building the graph in this tab…</div>
    <div class="ts-hint">About 100 seconds, no sound. Press Escape to stop at any time.</div>`;
  document.body.appendChild(gate);
  while (running && !isReady()) await sleep(300);
  const sub = gate.querySelector("#ts-sub");
  sub.textContent = "Click anywhere or press Space to start";
  sub.classList.add("ready");
  await new Promise((resolve) => {
    const go = (e) => {
      if (e.type === "keydown" && e.key !== " " && e.key !== "Enter") return;
      e.preventDefault();
      removeEventListener("keydown", go);
      gate.removeEventListener("click", go);
      resolve();
    };
    addEventListener("keydown", go);
    gate.addEventListener("click", go);
  });
  gate.remove();
  await sleep(600);

  for (const s of STEPS) {
    if (!running) break;
    const wait = Math.max(s.min || 0, readMs(s));
    if (s.end) {
      cap.hidden = true;
      const card = endCard();
      await sleep(wait);
      card.remove();
      break;
    }
    if (s.hash) location.hash = s.hash;
    cap.textContent = s.caption || ""; // caption changes together with the view
    cap.hidden = !s.caption;
    await sleep(s.hash ? 700 : 100);
    const atlas = document.getElementById("atlas");
    if (s.yearMs) atlas.dataset.yearMs = s.yearMs;
    if (s.click) document.querySelector(s.click)?.click();
    if (s.open) document.querySelector(s.open)?.setAttribute("open", "");
    if (s.scroll) document.querySelector(s.scroll)?.scrollIntoView({ behavior: "smooth", block: "center" });
    cap.textContent = s.caption || "";
    cap.hidden = !s.caption;
    await sleep(wait);
    delete atlas.dataset.yearMs;
  }
  cap.hidden = true;
  document.getElementById("tour-end")?.remove();
  removeEventListener("keydown", stop);
  running = false;
  location.hash = "#/map";
}
