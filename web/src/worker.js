// Runs Relate (WASM) off the main thread: loads the graph, derives, answers queries.
import init, { RelateDb } from "@relate/relate-wasm";
import { loadGraph } from "./graph.js";
import { makeQueries } from "./queries.js";

let queries = null;

async function start(base) {
  await init();
  const db = new RelateDb();
  const [graph, rules] = await Promise.all(
    ["graph.json", "rules.json"].map((f) => fetch(`${base}data/${f}`).then((r) => r.json())),
  );
  const t = performance.now();
  const timings = await loadGraph(db, graph, rules, (label) => postMessage({ type: "step", label }));
  queries = makeQueries(db);
  postMessage({ type: "ready", ms: Math.round(performance.now() - t), timings, rules: rules.derived, stats: queries.stats() });
}

onmessage = async ({ data }) => {
  if (data.type === "start") {
    try {
      await start(data.base);
    } catch (e) {
      postMessage({ type: "failed", error: String(e) });
    }
    return;
  }
  const { id, method, args } = data;
  try {
    postMessage({ type: "result", id, result: queries[method](...args) });
  } catch (e) {
    postMessage({ type: "result", id, error: String(e) });
  }
};
