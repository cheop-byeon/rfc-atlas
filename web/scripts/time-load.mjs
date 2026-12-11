// Measure how long the page takes to build the graph in a real Chrome, without a
// debugger attached (a debugger forces WebAssembly into a slow, unoptimised tier).
// Usage: node scripts/time-load.mjs [url]   (needs Google Chrome and a running `vite preview`)
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.argv[2] || "http://localhost:4173/";
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = mkdtempSync(join(tmpdir(), "rfc-atlas-chrome-"));
const port = 9333;
const proc = spawn(chrome, ["--headless=new", `--user-data-dir=${profile}`, "--no-first-run", `--remote-debugging-port=${port}`, "about:blank"], {
  stdio: "ignore",
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let targets;
  for (let i = 0; i < 50 && !targets; i++) {
    await wait(200);
    targets = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => null);
  }
  const page = targets.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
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

  const t0 = Date.now();
  await send("Page.navigate", { url });
  let foot = "";
  while (!foot && Date.now() - t0 < 120000) {
    await wait(500);
    foot = await evaluate("document.getElementById('foot')?.textContent.trim() || ''");
  }
  console.log(`page ready after ${((Date.now() - t0) / 1000).toFixed(1)} s (includes downloads)`);
  console.log(foot.replace(/\s+/g, " "));
  ws.close();
} finally {
  proc.kill();
  await wait(300);
  rmSync(profile, { recursive: true, force: true });
}
