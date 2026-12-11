// Runs Relate (WASM) off the main thread: loads the graph, derives, answers queries.
import init, { RelateDb } from "@relate/relate-wasm";
import { loadGraph } from "./graph.js";
import { makeQueries } from "./queries.js";

let queries = null;

// The page fetches graph.json once (the map needs it too) and hands it over.
async function start(graph, rules) {
  await init();
  const db = new RelateDb();
  const t = performance.now();
  const timings = await loadGraph(db, graph, rules, (label) => postMessage({ type: "step", label }));
  queries = makeQueries(db);
  postMessage({ type: "ready", ms: Math.round(performance.now() - t), timings, rules: rules.derived, stats: queries.stats() });
}

onmessage = async ({ data }) => {
  if (data.type === "start") {
    try {
      await start(data.graph, data.rules);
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
