"""End-to-end checks against the real RFC index, on cases whose answers are known."""

from pathlib import Path

import pytest

from rfc_atlas.build import build
from rfc_atlas.queries import Atlas, norm

INDEX = Path(__file__).resolve().parents[1] / "data" / "rfc-index.xml"
REFS = INDEX.parent / "datatracker" / "refnorm.jsonl"
pytestmark = pytest.mark.skipif(not INDEX.exists(), reason="run scripts/fetch.sh first")
needs_refs = pytest.mark.skipif(not REFS.exists(), reason="run `atlas fetch` first")


@pytest.fixture(scope="module")
def atlas(tmp_path_factory):
    store = tmp_path_factory.mktemp("store") / "rfc.rl"
    build(INDEX, store, INDEX.parent / "datatracker", log=lambda *_: None)
    return Atlas(str(store))


def test_norm():
    assert norm("rfc 0793") == norm("793") == "RFC793"
    with pytest.raises(ValueError):
        norm("draft-ietf-foo")


def test_http_11_resolves_to_the_2022_set(atlas):
    r = atlas.current("2616")
    assert not r["current"]
    assert [x["doc"]["id"] for x in r["replaced_by"]] == ["RFC9110", "RFC9111", "RFC9112"]
    chains = {x["doc"]["id"]: x["via"] for x in r["replaced_by"]}
    assert chains["RFC9111"] == ["RFC2616", "RFC7234", "RFC9111"]


def test_tcp_is_replaced_in_one_hop(atlas):
    r = atlas.current("793")
    assert [(x["doc"]["id"], x["hops"]) for x in r["replaced_by"]] == [("RFC9293", 1)]


def test_live_rfc_is_current(atlas):
    assert atlas.current("9293")["current"]


def test_spec_drops_updates_that_were_obsoleted(atlas):
    spec = atlas.spec("1035")["specs"][0]
    live = {u["doc"]["id"] for u in spec["read_with"]}
    dropped = {u["doc"]["id"]: u["replaced_by"] for u in spec["dropped_updates"]}
    assert "RFC2845" in dropped and dropped["RFC2845"] == ["RFC8945"]
    assert not live & set(dropped)
    assert all(u["hops"] == 1 for u in spec["read_with"])
    under = {}
    for g in spec["changes_to_updates"]:
        for c in g["changes"]:
            under.setdefault(c["doc"]["id"], set()).add(g["update"])
    assert {"RFC4033", "RFC4034", "RFC4035"} <= under["RFC6840"]  # one change, three updates it changes
    assert not live & set(under)


def test_lineage_sees_the_http_split_and_merge(atlas):
    r = atlas.lineage("2616")
    reshapes = {(e["type"], e["src"], e["dst"]) for e in r["reshapes"]}
    assert ("SPLIT_INTO", "RFC2616", "RFC7234") in reshapes
    assert ("MERGED_INTO", "RFC7231", "RFC9110") in reshapes


def test_path_uses_technical_edges_by_default(atlas):
    r = atlas.path("9112", "2817")
    assert r["found"]
    assert [x["type"] for x in r["rels"]] == ["OBSOLETES", "UPDATES"]


def test_unknown_rfc(atlas):
    with pytest.raises(LookupError):
        atlas.current("99999")


@needs_refs
def test_series_references_resolve_to_member_rfcs(atlas):
    deps = {d["doc"]["id"]: d["via"] for d in atlas.reading("9110", depth=1)["documents"]}
    assert "RFC3986" in deps  # cited as STD 66


@needs_refs
def test_citing_a_bcp_is_not_a_downref(atlas):
    downrefs = {d["doc"]["id"] for d in atlas.health("9110")["downrefs"]}
    assert "RFC2119" not in downrefs
    assert "RFC1950" in downrefs  # Informational, cited normatively by an Internet Standard


@needs_refs
def test_reading_list_flags_obsolete_dependencies(atlas):
    docs = {d["doc"]["id"]: d for d in atlas.reading("9112", depth=2)["documents"]}
    assert docs["RFC2234"]["replaced_by"] == ["RFC5234"]
    assert docs["RFC2234"]["depth"] == 2


@needs_refs
def test_path_follows_references(atlas):
    r = atlas.path("6817", "9293")
    assert r["found"] and len(r["rels"]) <= 3


def test_graph_describes_its_relationships(atlas):
    rows = atlas._q("MATCH (t:RelationshipType {name: 'EFFECTIVELY_REPLACED_BY'}) RETURN t.tier AS tier, t.rule AS rule, t.count AS n")
    assert rows and rows[0]["tier"] == "derived" and "OBSOLETES" in rows[0]["rule"] and rows[0]["n"] > 1000


# ---- spec drift scanner ----
from rfc_atlas.scan import mentions_in_text, scan  # noqa: E402


def test_mention_forms():
    text = "see RFC 2616, rfc-6265 and RFC#822\nhttps://www.rfc-editor.org/rfc/rfc9110.html\nRFC2616bis is not 2616"
    nums = [n for n, _, _ in mentions_in_text(text)]
    assert nums == [2616, 6265, 822, 9110]
    assert len(mentions_in_text("http://www.w3.org/Protocols/rfc2616/rfc2616-sec10.html")) == 1


def test_media_type_names_are_not_citations():
    assert mentions_in_text('ctype = "message/rfc822"') == []
    assert [n for n, _, _ in mentions_in_text('# headers per RFC 822 for "message/rfc822" parts')] == [822]


def test_scan_reports_replaced_rfcs(atlas, tmp_path):
    (tmp_path / "client.py").write_text("# Implements RFC 2616 caching\n# URIs per RFC 3986\n")
    (tmp_path / "node_modules").mkdir()
    (tmp_path / "node_modules" / "dep.js").write_text("// RFC 793")
    r = scan(atlas, tmp_path)
    by = {x["id"]: x for x in r["rfcs"]}
    assert set(by) == {"RFC2616", "RFC3986"}  # third-party folder skipped
    assert by["RFC2616"]["verdict"] == "replaced"
    assert {c["id"] for c in by["RFC2616"]["replaced_by"]} == {"RFC9110", "RFC9111", "RFC9112"}
    assert by["RFC2616"]["mentions"][0] == {"path": "client.py", "line": 1, "text": "# Implements RFC 2616 caching"}
    assert r["summary"]["replaced"] == 1 and r["summary"]["cited"] == 2


def test_replaced_rfc_also_lists_live_updaters(atlas, tmp_path):
    (tmp_path / "url.py").write_text("# URL syntax per RFC 1738\n")
    r = scan(atlas, tmp_path)["rfcs"][0]
    assert r["obsolete"] and "RFC3986" in r["changed_by"]
