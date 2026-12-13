# RFC Atlas

**Is your code following internet standards that have been replaced?** RFC Atlas maps how all 9,880 RFCs replace, update and depend on each other, as a graph in [Relate](https://relatedb.ai), and checks real software against it.

**Try it: <https://cheop-byeon.github.io/rfc-atlas/>**. Nothing to install: Relate builds the graph in your browser tab in about 5 seconds. For a guided, self-playing tour with captions (about 95 seconds), open [`#/tour`](https://cheop-byeon.github.io/rfc-atlas/#/tour) and click to start; press Escape to stop.

![Python's standard library on the RFC map: the RFCs it cites light up, replaced ones in orange with lines to their replacements in green](docs/map-python-drift.jpg)

**What it found:** Python's standard library mentions 105 RFCs, and 43 of them (41%) have been replaced by newer RFCs. nginx: 11 of 25 (44%). curl: 27 of 96 (28%). Five replaced RFCs turn up in all three, among them HTTP/1.1 from 1999 and HTTP/2 from 2015.

## What you can do

- **Check your code.** Drop a project folder on the *Spec drift* page, or run `atlas scan`. You get every RFC the code mentions, whether it is still current, what replaced it, and the files and lines that cite it. Files are read in your browser and never uploaded.
- **Explore the map.** Every RFC on one canvas, coloured by IETF area. Click one to light up what replaced it, what to read with it and what depends on it; play the time-lapse from 1969 to today.
- **Ask about any RFC.** Is it current? What do I read with it today? What must I read to implement it? Who depends on it? In the browser and as `atlas` commands with `--json` output.
- **Give agents the graph.** Relate's own MCP server serves it read-only, and the graph documents its own relationships, so an agent can check whether an RFC is current in one query.

## How it uses Relate

- **Relate mode: single file.** `atlas build` loads the RFC Editor index and 112,000 references from the IETF datatracker into one Relate `.rl` file, [`data/rfc.rl`](data/rfc.rl) (65 MB, committed), from Python, with no server. The CLI and the MCP server open that file; the website rebuilds the same graph in memory with Relate's WebAssembly build.
- **Cypher does the reasoning.** Ten derived relationships, such as "what replaced this, by which chain" or "which live RFCs cite an obsolete one", are Cypher rules run inside Relate: variable-length paths, `shortestPath`, `EXISTS` subqueries, `CALL { … UNION … }`. Every derived edge stores its rule and the path it came from.
- **The same rules in the browser.** The website ships only the declared relationships. Relate's WebAssembly build loads them in a Web Worker and runs the same rules (all but one, which needs informative references that are not shipped), so 63,829 derived relationships are computed in the visitor's tab, and every highlight, lens and scan verdict is a Cypher query there.
- **MCP for agents.** `relate serve --mcp stdio --read-only` on the built file, with no code of ours in between.

## Spec drift: is your code following replaced RFCs?

Code often names the RFC it implements (`# cookies as in RFC 2965`). When that RFC is replaced, nothing tells the code. RFC Atlas checks: give it a project and it lists every RFC the code mentions, whether each is still current, what replaced it and by which chain, and which files and lines cite it.

**Python's own standard library cites 105 RFCs, and 43 of them (41%) have been replaced**: `http/client.py` cites RFC 2616 and 7230 (now 9110–9112), `http/cookiejar.py` cites cookie RFCs 2965 and 2109 (replaced by 6265 in 2011), and RFC 822 from 1982 is still named in 10 files (now 5322). The [full finding](https://cheop-byeon.github.io/rfc-atlas/#/drift/python) links every mention to its line in CPython v3.14.10.

The same scan of two more projects, at fixed releases ([all findings](https://cheop-byeon.github.io/rfc-atlas/#/drift)):

| Project (code folders scanned) | RFCs cited | Replaced |
| --- | --- | --- |
| nginx 1.31.11 (`src`) | 25 | 11 (44%) |
| Python 3.14.10 standard library | 105 | 43 (41%) |
| curl 8.24.0 (`lib`, `src`, `include`) | 96 | 27 (28%) |

Five replaced RFCs appear in all three: RFC 822 (email format, 1982), RFC 2616 (HTTP/1.1, 1999), RFC 7540 (HTTP/2, replaced by 9113 in 2022), RFC 850 (Usenet dates) and RFC 6125 (TLS server identity, replaced by 9525). Even new code drifts: curl's HTTP Message Signatures support and nginx's HTTP priority code both cite RFC 8941 for Structured Fields, replaced by RFC 9651 in 2024.

A replaced RFC in code is a pointer worth checking, not necessarily a bug: an old format sometimes must still be read. When a replaced RFC was also changed by a still-current RFC, the report says so (RFC 1738 URLs were retired scheme by scheme, but what people read today is RFC 3986, which updated it).

- **In the browser:** the *Spec drift* page takes a dropped folder or pasted text. Files are read in the tab and never uploaded; the verdicts come from Relate running in the page. *See it on the map* lights up the project's RFCs, with replaced ones in orange and lines to their replacements.
- **In the terminal:** `atlas scan path/to/project` (add `--json` for tools and agents, `--all` to list current RFCs too).
- Test folders and third-party code (`node_modules`, `vendor`, `site-packages`, …) are skipped; media type names such as `message/rfc822` are not counted as citations. The browser and the CLI use the same rules and give the same result (checked on the Python standard library: 700 files, 105 RFCs, 493 mentions).
- `scripts/drift.py` publishes a finding for the *Spec drift in the wild* page from a scan of a public project at a fixed version.

![The map of all 9,880 RFCs, coloured by IETF area](docs/map-overview.jpg)

## Questions it answers about any RFC

The RFC Editor records which RFC obsoletes or updates which. That answers "what changed this document?" but not the questions people actually have:

- **Is this RFC still current, and if not, what replaced it?** RFC 2616 (HTTP/1.1) was split into six RFCs in 2014, and those were merged into three in 2022. The answer is 9110, 9111 and 9112, and the chain proves it.
- **What do I read today?** RFC 1035 (DNS) has 29 direct updates. 21 are still live and 8 were themselves replaced, e.g. 2845 (TSIG) by 8945.
- **What must I read to implement it?** HTTP/1.1 (9112) needs 11 documents directly, and one of them, RFC 3986, still cites the obsolete ABNF RFC 2234.
- **Who depends on it?** 350 live RFCs depend on RFC 3986 directly (including citations of STD 66), and 1,512 within two hops.
- **What looks wrong?** 293 live RFCs still cite RFC 5226 (IANA guidelines), replaced by RFC 8126 in 2017.
- **How are two RFCs connected?** LEDBAT (6817) and TCP (9293) both depend on ECN (3168).

## Try it

Needs Python 3.10+ (tested on 3.10, 3.12 and 3.14). The browser part also needs Node.js 20.19+ or 22.12+.

The built graph is committed as `data/rfc.rl`, so you can query it straight after cloning:

```sh
python3 -m venv .venv && . .venv/bin/activate
pip install -e .
atlas current 2616        # works right away on the committed data/rfc.rl
```

To rebuild it from the sources (about four minutes, most of it downloads; this overwrites `data/rfc.rl`):

```sh
scripts/fetch.sh          # downloads rfc-index.xml (about 14 MB) from rfc-editor.org
atlas fetch               # downloads references from the IETF datatracker (about 3 minutes, cached)
atlas build               # builds data/rfc.rl in about 10 seconds
```

```sh
atlas current 2616        # is it current? what replaced it, and by which chain
atlas spec 1035           # the base RFC, its live updates, changes to those updates, and updates that no longer apply
atlas spec 1035 --expand  # show each chain of changes to the updates
atlas lineage 2616        # the whole obsoletes family, with splits and merges
atlas path 6817 9293      # shortest connection between two RFCs (LEDBAT and TCP both depend on ECN)
atlas path 7 9293 --people      # no technical link from RFC 7 (1969): connect through shared authors and working groups
atlas neighbours 6817     # every edge touching an RFC
atlas reading 9112        # normative dependencies, two levels deep, obsolete ones flagged
atlas impact 3986         # live RFCs that depend on it, by working group
atlas health              # obsolete citations, downrefs and mutual dependencies across all RFCs
atlas health 9110         # the same for one RFC
atlas scan path/to/code   # spec drift: which RFCs the code cites, and which were replaced
```

To reproduce the spec drift finding on your own machine, scan your Python's standard library (the numbers depend on your Python version):

```sh
atlas scan "$(python3 -c 'import sysconfig; print(sysconfig.get_paths()["stdlib"])')"
```

Add `--json` to any query for machine-readable output.

### In the browser

**The map** shows all 9,880 RFCs at once (WebGL, sigma.js). RFCs sit close together when they come from the same working group or replace, update or cite each other, so the IETF areas form regions. Size shows how many RFCs depend on each one.

- **Click an RFC** to light up what replaced it, its replacement family, what to read with it, what it depends on and what depends on it. Every set comes from a Relate query in the browser.
- **Lenses** recolour the whole map with one finding: obsolete RFCs that are still cited, downrefs outside the registry, foundations (RFCs that 40 or more live RFCs depend on), and mutual dependencies.
- **The time-lapse (▶)** plays 1969 to today: RFCs appear as they are published and fade when they are replaced.

The detail views are **Spec in effect** (what to read with an RFC today), **Lineage** (its replacement history as a timeline) and **Health** (obsolete citations, downrefs and mutual dependencies).

The page ships only the declared relationships and the map positions. Relate's WebAssembly build loads the relationships into the visitor's tab and runs the same derivation rules as `atlas build`, from `rules.json`, so the derived tier is computed in the browser. This takes about 5 seconds in Chrome, inside a Web Worker. The map is drawn straight away; the highlights and lenses switch on when Relate is ready.

```sh
atlas export              # writes web/public/data/graph.json and rules.json
cd web
npm install
npm run layout            # map positions with ForceAtlas2 (about a minute, once per data change)
npm run build && npx vite preview   # then open http://localhost:4173
npm run smoke             # loads the graph into Relate WASM under Node and checks known answers
```

The map layout leaves citations of near-universal RFCs (cited normatively by more than 150 RFCs, such as RFC 2119) out of its pull, because they say nothing about family. The data itself keeps them.

### Embedding the map in another site

Another site can show the map and the lineage view without Relate's WebAssembly build. `atlas export-embed` writes the relationships the views need, precomputed from `data/rfc.rl`, to one gzipped file, and `npm run build:embed` bundles the views (sigma.js and graphology included) into one ES module:

```sh
atlas export-embed        # web/dist-embed/atlas-data.json.gz (about 540 KB)
cd web
npm run build:embed       # web/dist-embed/atlas-embed.js (about 125 KB gzipped)
npm run embed-check       # checks the embedded answers against Relate's for a sample of RFCs
```

The module exports `loadAtlas(url)`, which returns the data with `focus`, `lineage` and `search` methods, plus `AtlasMap` and `lineageSvg`. `AtlasMap` takes a `theme` option for pages with a light background. [Prism](https://github.com/cheop-byeon/prism) uses it for its RFC Graph page.

### Agents over MCP

Coding agents often cite obsolete RFCs. The graph can tell them what is current, and Relate's own MCP server serves it read-only to any MCP host, with no code of ours in between.

```sh
brew install relatedb/tap/relate      # Relate CLI (or see relatedb.ai/docs/get-started/install)

# Claude Code
claude mcp add rfc-atlas -- relate serve --mcp stdio --database "$PWD/data/rfc.rl" --read-only
```

For other MCP hosts, the server entry is:

```json
{ "mcpServers": { "rfc-atlas": {
    "command": "relate",
    "args": ["serve", "--mcp", "stdio", "--database", "/absolute/path/to/rfc-atlas/data/rfc.rl", "--read-only"] } } }
```

The server offers two tools, `get_schema` and `read_cypher`, and refuses writes. The graph documents itself: every relationship type is a `RelationshipType` node with its meaning, its tier, the Cypher rule that derived it, and its count. An agent's first query can be:

```cypher
MATCH (t:RelationshipType) RETURN t.name, t.tier, t.meaning, t.rule ORDER BY t.tier, t.name
```

| An agent asks | Cypher it can send |
| --- | --- |
| Is RFC 2616 current? | `MATCH (:RFC {id: 'RFC2616'})-[r:EFFECTIVELY_REPLACED_BY]->(c) RETURN c.id, c.title, r.via` |
| What do I read with RFC 1035? | `MATCH (:RFC {id: 'RFC1035'})-[r:IN_EFFECT_WITH]->(u) WHERE r.hops = 1 RETURN u.id, u.title` |
| Does my dependency list contain obsolete RFCs? | `MATCH (d:RFC)-[:EFFECTIVELY_REPLACED_BY]->(c) WHERE d.id IN $cited RETURN d.id, collect(c.id)` |

`python scripts/mcp_check.py` starts the server over stdio, as a host would, and runs these questions.

## The graph

| Tier | Relationship | Meaning |
| --- | --- | --- |
| declared | `OBSOLETES`, `UPDATES` | As published in the RFC index (both directions merged) |
| declared | `PART_OF` | Member of a BCP, STD or FYI number |
| declared | `FROM_WG`, `AUTHORED_BY` | Working group and authors |
| declared | `REFERENCES_NORMATIVE`, `REFERENCES_INFORMATIVE` | From the IETF datatracker; targets are RFCs or BCP/STD numbers |
| declared | `DOWNREF_APPROVED` | Downref approvals, mapped from the draft to its RFC |
| derived | `EFFECTIVELY_REPLACED_BY` | Obsolete RFC → the live RFCs at the end of its obsoletes chain (`via`, `hops`) |
| derived | `IN_EFFECT_WITH` | Live RFC → live RFCs that update it, directly or through live updates (`via`, `hops`) |
| derived | `SPLIT_INTO`, `MERGED_INTO` | One RFC obsoleted by several, or several by one |
| derived | `COUPLED_WITH` | Two RFCs updated by at least two of the same RFCs (`count`, `via`) |
| derived | `DEPENDS_ON` | Normative reference with BCP/STD numbers resolved to member RFCs (`via_series`) |
| derived | `CITES_OBSOLETE` | Live RFC depends on an obsolete one (`already_obsolete` if it was replaced before the citing RFC appeared). Can be deliberate, e.g. in RFCs that deprecate older versions |
| derived | `DOWNREF` | Standards-track or BCP RFC depends on a lower-maturity document (`in_registry` per RFC 8067). Citing a BCP is never a downref |
| derived | `REFERENCE_CYCLE` | Two RFCs that depend on each other |
| derived | `PUBLISHED_WITH` | Same working group, same month, and one cites the other |

Nodes: `RFC`, `Series`, `WorkingGroup`, `Person`. The derived rules are in [`rfc_atlas/build.py`](rfc_atlas/build.py).

Known limits: the datatracker has references for 97–99% of RFCs since 2000, 78% from the 1990s, and few before that. `DOWNREF` compares the citing RFC's status at publication with the cited RFC's status today.

Planned next: IANA registries (which RFCs extend which protocols) and an extension-map view.

## Data

- [rfc-index.xml](https://www.rfc-editor.org/rfc-index.xml) from the RFC Editor, downloaded by `scripts/fetch.sh`.
- References and downref approvals from the [IETF datatracker API](https://datatracker.ietf.org/api/v1/doc/relateddocument/), downloaded by `atlas fetch` and cached in `data/datatracker/`.

The downloads are not committed. The graph built from them is: `data/rfc.rl` (built on 2026-12-11 from that day's index and datatracker data). `atlas build` regenerates it.

## Tools and AI use

**Relate** (relate-db 1.6.0 for Python, @relate/relate-wasm 1.6.0 for the browser):

- Embedded use from Python: one graph file (`data/rfc.rl`), no server.
- Cypher for every derived relationship: variable-length paths (`[:OBSOLETES*1..20]`), `shortestPath` with typed relationships, `EXISTS` subqueries, `CALL { … UNION … }`, `UNWIND` batches for loading, and uniqueness constraints.
- The WebAssembly build, in a Web Worker, which runs the same derivation rules in the browser.
- Relate's MCP server (`relate serve --mcp stdio --read-only`), which serves the built graph to agents.

**Other tools:** Python standard library (XML parsing, HTTP), pytest, sigma.js and graphology (map rendering and ForceAtlas2 layout), Vite for the web build, GitHub Actions and Pages for deployment.

**AI use:** the code, the README and the relationship design were written with Claude (Anthropic) as a coding assistant, working with the author, who chose the problem and the scope and reviewed the results. The checks against known RFC histories (HTTP/1.1, TCP, DNS) are in the tests.

## Tests

```sh
pip install pytest && pytest
```

The tests build the real graph and check cases with known answers (HTTP/1.1, TCP, DNS). `npm run smoke` in `web/` does the same for the browser build.

## License

[Apache-2.0](LICENSE).
