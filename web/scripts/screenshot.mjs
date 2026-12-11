// Capture README screenshots of the running site in headless Chrome (no debugger attached).
// Usage: node scripts/screenshot.mjs [base url] [out dir]   (needs Google Chrome and `vite preview`)
// Each shot: a list of hashes visited in order (state such as a loaded scan carries over), then a wait.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const base = process.argv[2] || "http://localhost:4173/";
const outDir = process.argv[3] || new URL("../../docs/", import.meta.url).pathname;
const SHOTS = [
  { file: "map-python-drift.jpg", steps: ["#/drift/python", "#/map/scan"], wait: 2500 },
  { file: "map-overview.jpg", steps: ["#/map"], wait: 2000 },
  { file: "map-focus-2616.jpg", steps: ["#/map/2616"], wait: 2500, needsRelate: true },
  { file: "drift-page.jpg", steps: ["#/drift"], wait: 1500 },
];

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = mkdtempSync(join(tmpdir(), "rfc-atlas-shot-"));
const port = 9334;
const proc = spawn(chrome, ["--headless=new", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", `--remote-debugging-port=${port}`, "about:blank"], { stdio: "ignore" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(outDir, { recursive: true });

try {
  let targets;
  for (let i = 0; i < 50 && !targets; i++) {
    await wait(200);
    targets = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => null);
  }
  const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let seq = 0;
  const waiting = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (waiting.has(msg.id)) waiting.get(msg.id)(msg.result), waiting.delete(msg.id);
  };
  const send = (method, params = {}) =>
    new Promise((r) => {
      const id = ++seq;
      waiting.set(id, r);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true })).result.value;

  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 860, deviceScaleFactor: 2, mobile: false });
  await send("Page.navigate", { url: base });
  // Wait until Relate has finished, so every shot shows the full picture.
  for (let i = 0; i < 120; i++) {
    await wait(500);
    if ((await evaluate("document.getElementById('pill')?.classList.contains('done')")) === true) break;
  }
  for (const shot of SHOTS) {
    for (const h of shot.steps) {
      await evaluate(`location.hash = ${JSON.stringify(h)}`);
      await wait(900);
    }
    await evaluate("window.scrollTo(0, 0)");
    await wait(shot.wait);
    const { data } = await send("Page.captureScreenshot", { format: "jpeg", quality: 82 });
    writeFileSync(join(outDir, shot.file), Buffer.from(data, "base64"));
    console.log(`saved ${shot.file}`);
  }
  ws.close();
} finally {
  proc.kill();
  await wait(300);
  rmSync(profile, { recursive: true, force: true });
}
