// Entry point for hosts that embed the map and lineage views (for example Prism).
// Instead of running the Cypher rules in Relate's WebAssembly build, it reads the
// relationships `atlas export-embed` precomputed from the built graph, and answers
// the same questions as queries.js (focus, lineage, search) with plain lookups.
export { AREAS, AtlasMap, DARK_THEME, ROLES, shortTitle } from "./map.js";
export { lineageSvg } from "./lineage.js";
export { AtlasData, FORMAT_VERSION, loadAtlas, norm } from "./atlas-data.js";
