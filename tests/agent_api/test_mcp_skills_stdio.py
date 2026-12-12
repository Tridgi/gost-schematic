"""End-to-end modern Skills requests over the production stdio entry point."""

import hashlib
import json
import subprocess
import sys
from pathlib import Path

import yaml

URI = "skill://gost-schematic/SKILL.md"
META = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
    "io.modelcontextprotocol/clientInfo": {"name": "skills-test", "version": "1"},
}


def test_skills_stdio():
    raw = (Path(__file__).parents[2] / "skills/gost-schematic/SKILL.md").read_bytes()
    calls = [
        ("server/discover", {}),
        ("skills/get", {"uri": URI}),
        ("skills/list", {}),
        ("resources/list", {}),
        ("resources/read", {"uri": URI}),
        ("tools/list", {}),
        ("tools/call", {"name": "schematic_list_views", "arguments": {}}),
        ("skills/get", {"uri": "skill://other/SKILL.md"}),
        ("resources/read", {"uri": "skill://gost-schematic/../SKILL.md"}),
        ("resources/read", {"uri": "file:///etc/passwd"}),
        ("skills/list", {"_meta": {}}),
        ("skills/list", {"_meta": {**META, "io.modelcontextprotocol/protocolVersion": "0"}}),
        ("resources/directory/read", {"uri": "skill://gost-schematic"}),
    ]
    lines = [
        json.dumps({"jsonrpc": "2.0", "id": i, "method": method, "params": {"_meta": META, **p}})
        for i, (method, p) in enumerate(calls)
    ]
    proc = subprocess.run(
        [sys.executable, "-m", "gost_schematic.mcp_server"],
        input="\n".join(lines) + "\n", encoding="utf-8", capture_output=True, check=True, timeout=30,
    )
    frames = [json.loads(line) for line in proc.stdout.splitlines()]
    assert [f["id"] for f in frames] == list(range(len(calls)))
    discover, direct, listing, resources, read, tools, call = [f["result"] for f in frames[:7]]
    for result in (discover, direct, listing, resources, read, tools):
        assert result["resultType"] == "complete"
        assert result["ttlMs"] >= 0 and result["cacheScope"] == "public"
    assert discover["supportedVersions"] == ["2026-07-28"]
    caps = discover["capabilities"]
    assert caps["extensions"] == {"io.modelcontextprotocol/skills": {}}
    assert "resources" in caps and "tools" in caps
    entry = direct["skill"]
    assert listing["skills"] == [entry]
    assert entry["uri"] == URI
    assert entry["frontmatter"] == yaml.safe_load(raw.decode().split("---", 2)[1])
    assert entry["resources"] == [{
        "uri": URI, "size": len(raw), "digest": "sha256:" + hashlib.sha256(raw).hexdigest(),
    }]
    assert [r["uri"] for r in resources["resources"]] == [URI]
    content, = read["contents"]
    assert content["uri"] == URI and content["mimeType"] == "text/markdown"
    assert content["text"].encode() == raw
    assert all(t["annotations"]["readOnlyHint"] for t in tools["tools"])
    assert not call["isError"] and call["resultType"] == "complete"
    assert [f["error"]["code"] for f in frames[7:]] == [-32602] * 4 + [-32022, -32601]
