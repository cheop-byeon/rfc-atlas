"""Talk to Relate's MCP server over stdio, the way an agent host would.

Starts `relate serve --mcp stdio` on the built graph (read-only), lists its
tools, reads the schema, and asks the questions from the README in Cypher.
Usage: python scripts/mcp_check.py [path/to/rfc.rl]
"""

from __future__ import annotations

import json
import subprocess
import sys

STORE = sys.argv[1] if len(sys.argv) > 1 else "data/rfc.rl"

QUESTIONS = [
    (
        "Is RFC 2616 current? If not, what replaced it?",
        "MATCH (:RFC {id: 'RFC2616'})-[r:EFFECTIVELY_REPLACED_BY]->(c:RFC) "
        "RETURN c.id AS current, c.title AS title, r.via AS chain ORDER BY c.num",
    ),
    (
        "What do I read with RFC 1035 (DNS) today?",
        "MATCH (:RFC {id: 'RFC1035'})-[r:IN_EFFECT_WITH]->(u:RFC) WHERE r.hops = 1 "
        "RETURN count(u) AS live_updates, collect(u.id)[..5] AS first_five",
    ),
    (
        "Which obsolete RFCs do live RFCs still cite most?",
        "MATCH (s:RFC)-[:CITES_OBSOLETE]->(d:RFC) "
        "RETURN d.id AS obsolete, d.title AS title, count(s) AS cited_by ORDER BY cited_by DESC LIMIT 3",
    ),
]


class Client:
    def __init__(self, cmd: list[str]):
        self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self.next_id = 0

    def send(self, method: str, params: dict | None = None, notify: bool = False) -> dict | None:
        msg = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            msg["params"] = params
        if not notify:
            self.next_id += 1
            msg["id"] = self.next_id
        self.proc.stdin.write(json.dumps(msg) + "\n")
        self.proc.stdin.flush()
        if notify:
            return None
        while True:
            line = self.proc.stdout.readline()
            if not line:
                raise RuntimeError(f"server closed: {self.proc.stderr.read()}")
            reply = json.loads(line)
            if reply.get("id") == msg["id"]:
                if "error" in reply:
                    raise RuntimeError(reply["error"])
                return reply["result"]

    def close(self) -> None:
        self.proc.stdin.close()
        self.proc.wait(timeout=10)


def text_of(result: dict) -> str:
    return "\n".join(c.get("text", "") for c in result.get("content", []) if c.get("type") == "text")


def main() -> int:
    c = Client(["relate", "serve", "--mcp", "stdio", "--database", STORE, "--read-only"])
    try:
        init = c.send(
            "initialize",
            {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "rfc-atlas-check", "version": "0.1"}},
        )
        print(f"server: {init['serverInfo']['name']} {init['serverInfo'].get('version', '')}, protocol {init['protocolVersion']}")
        c.send("notifications/initialized", notify=True)

        tools = c.send("tools/list")["tools"]
        print("tools:", ", ".join(t["name"] for t in tools))

        schema = text_of(c.send("tools/call", {"name": "get_schema", "arguments": {}}))
        print(f"schema: {len(schema)} characters; mentions EFFECTIVELY_REPLACED_BY: {'EFFECTIVELY_REPLACED_BY' in schema}")

        # An agent's first step: read what the relationships mean, from the graph itself.
        guide = text_of(c.send("tools/call", {"name": "read_cypher", "arguments": {
            "statement": "MATCH (t:RelationshipType) WHERE t.tier = 'derived' RETURN t.name AS name, t.meaning AS meaning ORDER BY t.name LIMIT 3"}}))
        rows = json.loads(guide)["rows"]
        print("relationship guide (first 3 derived):")
        for r in rows:
            print(f"  {r['name']}: {r['meaning'][:110]}")

        for question, cypher in QUESTIONS:
            out = text_of(c.send("tools/call", {"name": "read_cypher", "arguments": {"statement": cypher}}))
            print(f"\nQ: {question}\n  {json.dumps(json.loads(out)['rows'])[:400]}")

        refused = c.send("tools/call", {"name": "read_cypher", "arguments": {"statement": "CREATE (:RFC {id: 'X'})"}})
        print(f"\nwrite attempt refused: {refused.get('isError', False)} ({text_of(refused)[:120]})")
    finally:
        c.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
