// A self-playing tour of the site (#/tour), with captions so it works without sound.
// It only drives the page the way a visitor would: changing the address, clicking the
// same buttons, scrolling. Press Escape to stop.

const STEPS = [
  { hash: "#/map", wait: 6500, caption: "RFC Atlas: all 9,880 RFCs as one graph, built by Relate inside this browser tab" },
  { hash: "#/map/2616", wait: 8000, caption: "HTTP/1.1 (RFC 2616, 1999) was replaced by RFC 9110, 9111 and 9112 in 2022. Pink: the 103 live RFCs that still cite it" },
  { hash: "#/map", wait: 1200, caption: "" },
  { click: '[data-lens="cited-obsolete"]', wait: 6500, caption: "Lens: 616 obsolete RFCs are still cited 6,091 times by live RFCs" },
  { click: '[data-lens="cited-obsolete"]', wait: 300, caption: "" },
  { hash: "#/drift", wait: 5000, caption: "Spec drift: is your code following RFCs that have been replaced?" },
  { scroll: ".findings", wait: 4500, caption: "Real projects, scanned at fixed releases: nginx 44%, Python 41%, curl 28% of cited RFCs replaced" },
  { hash: "#/drift/python", wait: 4500, caption: "Python's standard library: 43 of the 105 RFCs it mentions have been replaced" },
  { open: ".drift-item:nth-of-type(2)", scroll: ".drift-item:nth-of-type(2)", wait: 5500, caption: "Each one: what to read today, the replacement chain, and every file and line that cites it" },
  { hash: "#/map/scan", wait: 7500, caption: "On the map: Python's RFCs. Orange = replaced, green = what to read today" },
  { hash: "#/spec/1035", wait: 6000, caption: "Any RFC: what to read with DNS (RFC 1035) today, and which updates no longer apply" },
  { hash: "#/lineage/2616", wait: 6000, caption: "How HTTP/1.1 evolved: split into six RFCs in 2014, merged into three in 2022" },
  { hash: "#/map", wait: 1500, caption: "57 years of RFCs: they appear as they are published and fade when replaced" },
  { click: "#play", wait: 21500, caption: "57 years of RFCs: they appear as they are published and fade when replaced" },
  { end: true, wait: 6000 },
];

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
    if (s.end) {
      cap.hidden = true;
      const card = endCard();
      await sleep(s.wait);
      card.remove();
      break;
    }
    if (s.hash) location.hash = s.hash;
    await sleep(s.hash ? 700 : 100);
    if (s.click) document.querySelector(s.click)?.click();
    if (s.open) document.querySelector(s.open)?.setAttribute("open", "");
    if (s.scroll) document.querySelector(s.scroll)?.scrollIntoView({ behavior: "smooth", block: "center" });
    cap.textContent = s.caption || "";
    cap.hidden = !s.caption;
    await sleep(s.wait);
  }
  cap.hidden = true;
  document.getElementById("tour-end")?.remove();
  removeEventListener("keydown", stop);
  running = false;
  location.hash = "#/map";
}
