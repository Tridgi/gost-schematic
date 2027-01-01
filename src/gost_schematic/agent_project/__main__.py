"""Trusted local P1.1 demo CLI; not an MCP edit endpoint."""
import argparse
import json
from pathlib import Path

from .catalog import ProjectError
from .service import ProjectService
from .trusted_import import import_six_part, new_ids
from .v2_bridge import e3_to_v2, import_v2_to_workspace


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", required=True, type=Path,
                        help="Trusted host-selected storage root; not an MCP user path")
    commands = parser.add_subparsers(dest="command", required=True)
    first = commands.add_parser("import-six-part")
    first.add_argument("--project-id")
    first.add_argument("--idempotency-key")
    import_v2 = commands.add_parser("import-v2")
    import_v2.add_argument("source", type=Path, help="Path to a gscad-project v2 JSON file")
    import_v2.add_argument("--project-id")
    import_v2.add_argument("--idempotency-key")
    import_v2.add_argument("--title")
    export_v2 = commands.add_parser("export-v2")
    export_v2.add_argument("project_id")
    export_v2.add_argument("output", type=Path, help="Destination gscad-project v2 JSON file")
    export_v2.add_argument("--revision")
    export_v2.add_argument("--paper", default="A3 landscape")
    opened = commands.add_parser("open")
    opened.add_argument("project_id")
    opened.add_argument("--revision")
    render = commands.add_parser("render")
    render.add_argument("project_id")
    render.add_argument("revision")
    render.add_argument("--component")
    args = parser.parse_args()
    try:
        if args.command == "import-six-part":
            project_id, request_id = new_ids()
            snapshot = import_six_part(args.workspace,
                project_id=args.project_id or project_id,
                idempotency_key=args.idempotency_key or request_id)
            result = {"project_id": snapshot.head.project_id,
                      "revision": snapshot.head.revision,
                      "generation": snapshot.head.generation}
        elif args.command == "import-v2":
            project_id, request_id = new_ids()
            snapshot, report = import_v2_to_workspace(
                args.workspace,
                args.source,
                project_id=args.project_id or project_id,
                idempotency_key=args.idempotency_key or request_id,
                title=args.title,
            )
            result = {"project_id": snapshot.head.project_id,
                      "revision": snapshot.head.revision,
                      "generation": snapshot.head.generation,
                      "bridge_report": report}
        elif args.command == "export-v2":
            service = ProjectService.for_workspace(args.workspace)
            snapshot = service.open_project(args.project_id, args.revision)
            doc = e3_to_v2(snapshot, service.catalog, paper=args.paper, validate_output=True)
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(
                json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8",
            )
            result = {"project_id": snapshot.head.project_id,
                      "revision": snapshot.project.revision,
                      "output": str(args.output),
                      "paper": args.paper,
                      "component_count": len(doc["project"]["components"]),
                      "net_count": len(doc["project"]["nets"]),
                      "wire_count": len(doc["project"]["sheets"][0]["wires"])}
        else:
            service = ProjectService.for_workspace(args.workspace)
            if args.command == "open":
                snapshot = service.open_project(args.project_id, args.revision)
                result = service.validate_project(args.project_id,
                                                   snapshot.project.revision)
            else:
                result = service.export_project_view(
                    args.project_id, args.revision, reference=args.component,
                )
        print(json.dumps(result, ensure_ascii=False, sort_keys=True, indent=2))
    except ProjectError as exc:
        parser.exit(2, f"{exc.code}: {exc}\n")


if __name__ == "__main__":
    main()
