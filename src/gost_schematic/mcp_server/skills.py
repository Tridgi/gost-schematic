"""One fixed read-only Agent Skill, served from the same bytes as its manifest."""

import hashlib
from pathlib import Path

import yaml

URI = "skill://gost-schematic/SKILL.md"
MIME = "text/markdown"


def _read_skill() -> bytes:
    module = Path(__file__).resolve()
    # Editable builds map this package to src/ but keep the skill at repository root.
    if module.parents[2].name == "src" and (module.parents[3] / "pyproject.toml").is_file():
        return (module.parents[3] / "skills/gost-schematic/SKILL.md").read_bytes()
    return (module.parent / "skill/SKILL.md").read_bytes()


def _manifest(raw: bytes) -> dict:
    lines = raw.decode("utf-8").splitlines()
    if not lines or lines[0] != "---":
        raise ValueError("Missing SKILL.md frontmatter")
    fields = yaml.safe_load("\n".join(lines[1:lines.index("---", 1)]))
    if fields.get("name") != "gost-schematic" or not fields.get("description"):
        raise ValueError("Invalid SKILL.md frontmatter")
    return {
        "uri": URI,
        "frontmatter": fields,
        "resources": [{
            "uri": URI, "size": len(raw), "digest": "sha256:" + hashlib.sha256(raw).hexdigest(),
        }],
    }


_raw = _read_skill()
ENTRY = _manifest(_raw)
TEXT = _raw.decode("utf-8")
