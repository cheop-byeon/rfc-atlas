"""rfc-atlas command line.

    atlas build                      build data/rfc.rl from data/rfc-index.xml
    atlas current 2616               is it current? what replaced it, and how
    atlas spec 1035 [--expand]       what to read today
    atlas lineage 2616               the obsoletes family around an RFC
    atlas path 7230 2817 [--people]  how two RFCs are connected
    atlas neighbours 6817            every edge touching an RFC
    atlas reading 9110 [--depth 2]   what to read to implement it
    atlas impact 3986                who depends on it
    atlas health [9110]              obsolete citations, downrefs, cycles
    atlas scan path/to/project       spec drift: which RFCs the code cites, and which were replaced

Add --json to any query for agent-ready output.
"""

from __future__ import annotations

import argparse
import json
import sys

STORE = "data/rfc.rl"
INDEX = "data/rfc-index.xml"


def _doc(d: dict) -> str:
    flag = "  [obsolete]" if d.get("obsolete") else ""
    return f"{d['id']:<8} {d.get('year') or '':<5} {d.get('title') or ''}  ({(d.get('status') or '').lower()}){flag}"


def show_current(r: dict) -> None:
    print(_doc(r["rfc"]))
    if r["current"]:
        print("  current: nothing obsoletes it")
        return
    print("  replaced by:")
    for x in r["replaced_by"]:
        print(f"    {_doc(x['doc'])}")
        print(f"      chain: {' -> '.join(x['via'])}")


def show_spec(r: dict, expand: bool = False) -> None:
    if not r["current"]:
        print(f"{r['asked']['id']} is obsolete; reading its replacements instead.\n")
    for s in r["specs"]:
        print(_doc(s["base"]))
        print(f"  read with ({len(s['read_with'])} live updates):")
        for u in s["read_with"]:
            print(f"    {_doc(u['doc'])}")
        if s["changes_to_updates"]:
            n = len({c["doc"]["id"] for g in s["changes_to_updates"] for c in g["changes"]})
            print(f"  changes to those updates ({n}, context only):")
            for g in s["changes_to_updates"]:
                if expand:
                    for c in g["changes"]:
                        print(f"    {' <- '.join(c['via'][1:])}   {c['doc']['title']}")
                else:
                    ids = ", ".join(c["doc"]["id"] for c in g["changes"])
                    print(f"    {g['update']} <- {ids}")
            if not expand:
                print("    (--expand to see each chain)")
        if s["dropped_updates"]:
            print("  updates that no longer apply (themselves obsoleted):")
            for u in s["dropped_updates"]:
                repl = f"  -> {', '.join(u['replaced_by'])}" if u["replaced_by"] else ""
                print(f"    {_doc(u['doc'])}{repl}")
        print()


def show_lineage(r: dict) -> None:
    by_id = {n["id"]: n for n in r["nodes"]}
    print(f"{len(r['nodes'])} RFCs in the obsoletes family of {r['rfc']}:\n")
    for n in r["nodes"]:
        print(f"  {_doc(n)}")
    print("\nobsoletes edges:")
    for e in r["edges"]:
        print(f"  {e['src']} ({by_id[e['src']]['year']}) obsoletes {e['dst']} ({by_id[e['dst']]['year']})")
    reshapes = {}
    for e in r["reshapes"]:
        reshapes.setdefault((e["type"], e["src"] if e["type"] == "SPLIT_INTO" else e["dst"]), []).append(
            e["dst"] if e["type"] == "SPLIT_INTO" else e["src"]
        )
    for (kind, key), others in sorted(reshapes.items()):
        if kind == "SPLIT_INTO":
            print(f"  split:  {key} -> {', '.join(sorted(others))}")
        else:
            print(f"  merge:  {', '.join(sorted(others))} -> {key}")


def show_path(r: dict) -> None:
    if not r["found"]:
        hint = "" if r["via_people"] else " (try --people)"
        print(f"no technical connection between {r['from']} and {r['to']} within the hop limit{hint}")
        return
    parts = [r["nodes"][0]["id"]]
    for rel, node in zip(r["rels"], r["nodes"][1:]):
        arrow = f"-{rel['type']}->" if rel["dst"] == node["id"] else f"<-{rel['type']}-"
        parts.append(f" {arrow} {node['id']}")
    print("".join(parts))
    for n in r["nodes"]:
        print(f"  {n['id']:<12} {n['label']:<13} {n.get('title') or ''}")


def show_neighbours(r: dict) -> None:
    print(f"{r['rfc']}: {len(r['edges'])} edges")
    for e in r["edges"]:
        arrow = "->" if e["outgoing"] else "<-"
        print(f"  {e['tier']:<9} {arrow} {e['type']:<24} {e['other']:<12} {e.get('title') or ''}")


def show_reading(r: dict) -> None:
    if not r["current"]:
        print(f"{r['asked']['id']} is obsolete; reading list for its replacements.")
    print("start from:")
    for b in r["bases"]:
        print(f"  {_doc(b)}")
    level = 0
    for x in r["documents"]:
        if x["depth"] != level:
            level = x["depth"]
            print(f"\ndepth {level}:")
        note = f"   -> now {', '.join(x['replaced_by'])}" if x["replaced_by"] else ""
        via = f"   via {' -> '.join(x['via'][1:-1])}" if x["depth"] > 1 else ""
        print(f"  {_doc(x['doc'])}{note}{via}")
    print(f"\n{len(r['documents'])} documents within {r['depth']} hops")


def show_impact(r: dict) -> None:
    print(f"{r['rfc']}: {len(r['direct'])} live RFCs depend on it directly, {r['within_two_hops']} within two hops")
    print("by working group: " + ", ".join(f"{g} {n}" for g, n in r["by_wg"][:10]))
    for d in r["direct"][:15]:
        print(f"  {_doc(d)}")
    if len(r["direct"]) > 15:
        print(f"  ... {len(r['direct']) - 15} more (--json for all)")


def show_health(r: dict) -> None:
    if "totals" in r:
        print("across all RFCs: " + ", ".join(f"{k} {v}" for k, v in sorted(r["totals"].items())))
        print("\nobsolete RFCs most cited by live RFCs:")
        for x in r["most_cited_obsolete"]:
            print(f"  {x['cited_by_live']:>4}  {_doc(x['doc'])}  -> {', '.join(x['replaced_by'])}")
        return
    print(_doc(r["rfc"]))
    if r["live_rfcs_citing_it_while_obsolete"]:
        print(f"  cited by {r['live_rfcs_citing_it_while_obsolete']} live RFCs although it is obsolete")
    print(f"  depends on {len(r['cites_obsolete'])} obsolete RFCs (may be deliberate, e.g. when deprecating them):")
    for x in r["cites_obsolete"]:
        when = "already replaced when cited" if x["already_obsolete"] else "replaced later"
        print(f"    {_doc(x['doc'])}  -> {', '.join(x['obsoleted_by'])}  ({when})")
    print(f"  downrefs ({len(r['downrefs'])}):")
    for x in r["downrefs"]:
        reg = "in downref registry" if x["in_registry"] else "not in registry"
        print(f"    {_doc(x['doc'])}  ({reg})")
    if r["mutual_dependencies"]:
        print("  depends on, and is depended on by:")
        for x in r["mutual_dependencies"]:
            print(f"    {_doc(x['doc'])}")


def show_scan(r: dict, verbose: bool = False) -> None:
    s = r["summary"]
    print(f"read {s['files_read']} files; {s['files_citing']} cite {s['cited']} RFCs.")
    if not s["cited"]:
        return
    print(f"  {s['replaced']} replaced ({s['replaced_share']:.0%}), {s['current_with_updates']} current with later updates, {s['current']} current.\n")
    for x in r["rfcs"]:
        if x["obsolete"]:
            now = ", ".join(f"RFC {c['id'][3:]}" for c in x["replaced_by"]) or "no replacement"
            print(f"  REPLACED  RFC {x['num']:<5} {x['year']}  {x['title'][:60]}")
            print(f"            read today: {now}   ({x['files']} file{'s' if x['files'] != 1 else ''})")
        elif verbose:
            note = f"  + {x['live_updates']} live updates" if x["live_updates"] else ""
            print(f"  current   RFC {x['num']:<5} {x['year']}  {x['title'][:60]}{note}")
        if verbose or x["obsolete"]:
            for m in x["mentions"][:3]:
                print(f"            {m['path']}:{m['line']}")
    if not verbose:
        print("\n  (--all to list current RFCs too, --json for everything)")
    if r["not_rfcs"]:
        print(f"\n  mentions of numbers that are not RFCs: {', '.join(r['not_rfcs'][:10])}")


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="atlas", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--store", default=STORE)
    sub = p.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("--index", default=INDEX)
    for name in ("current", "spec", "lineage", "neighbours"):
        s = sub.add_parser(name)
        s.add_argument("rfc")
        s.add_argument("--json", action="store_true")
        if name == "spec":
            s.add_argument("--expand", action="store_true", help="show each chain of changes to the updates")
    s = sub.add_parser("reading")
    s.add_argument("rfc")
    s.add_argument("--depth", type=int, default=2)
    s.add_argument("--json", action="store_true")
    s = sub.add_parser("impact")
    s.add_argument("rfc")
    s.add_argument("--json", action="store_true")
    s = sub.add_parser("health")
    s.add_argument("rfc", nargs="?")
    s.add_argument("--json", action="store_true")
    s = sub.add_parser("scan", help="which RFCs a codebase cites, and which have been replaced")
    s.add_argument("path")
    s.add_argument("--tests", action="store_true", help="include test folders")
    s.add_argument("--all", action="store_true", help="list current RFCs too")
    s.add_argument("--json", action="store_true")
    s = sub.add_parser("fetch", help="download references from the IETF datatracker into data/datatracker")
    s.add_argument("--refresh", action="store_true")
    sub.add_parser("export", help="write the graph and rules for the web views into web/public/data")
    s = sub.add_parser("export-embed", help="write precomputed map data for hosts that embed the map (e.g. Prism)")
    s.add_argument("--out", default="web/dist-embed")
    s = sub.add_parser("path")
    s.add_argument("a")
    s.add_argument("b")
    s.add_argument("--people", action="store_true", help="also connect through shared authors and working groups")
    s.add_argument("--json", action="store_true")
    args = p.parse_args(argv)

    if args.cmd == "build":
        from .build import build

        build(args.index, args.store)
        return 0

    if args.cmd == "export":
        from .export import export

        export(args.store)
        return 0

    if args.cmd == "export-embed":
        from .embed import export_embed

        export_embed(args.store, out_dir=args.out)
        return 0

    if args.cmd == "fetch":
        from .datatracker import fetch_all

        fetch_all(refresh=args.refresh)
        return 0

    from .queries import Atlas

    atlas = Atlas(args.store)
    try:
        if args.cmd == "current":
            result, show = atlas.current(args.rfc), show_current
        elif args.cmd == "spec":
            result, show = atlas.spec(args.rfc), (lambda r: show_spec(r, args.expand))
        elif args.cmd == "lineage":
            result, show = atlas.lineage(args.rfc), show_lineage
        elif args.cmd == "reading":
            result, show = atlas.reading(args.rfc, args.depth), show_reading
        elif args.cmd == "impact":
            result, show = atlas.impact(args.rfc), show_impact
        elif args.cmd == "health":
            result, show = atlas.health(args.rfc), show_health
        elif args.cmd == "scan":
            from .scan import scan

            result, show = scan(atlas, args.path, args.tests), (lambda r: show_scan(r, args.all))
        elif args.cmd == "neighbours":
            result, show = atlas.neighbours(args.rfc), show_neighbours
        else:
            result, show = atlas.path(args.a, args.b, people=args.people), show_path
    except (LookupError, ValueError) as e:
        if getattr(args, "json", False):
            print(json.dumps({"error": str(e)}))
        else:
            print(f"error: {e}", file=sys.stderr)
        return 1
    if args.json:
        print(json.dumps(result, indent=2))
    else:
        show(result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
