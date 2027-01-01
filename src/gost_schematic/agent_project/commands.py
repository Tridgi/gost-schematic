"""Typed, validated mutation commands for ProjectService.apply_transaction.

Commands are immutable dataclasses describing a *requested change* to the
electrical project. They never mutate state by themselves: ProjectService
applies them against a revision snapshot, validates the resulting model and
publishes it atomically (CAS on revision+generation).

No command accepts a filesystem path, arbitrary JSON patch or Python
expression. Physical pins and Nets are resolved only through the locked
catalog, never from symbol artwork or instance labels.
"""
from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True, slots=True)
class AddComponentCommand:
    """Place a new component instance from the installed physical catalog.

    reference must be unique among existing components. origin is in integer
    micrometres. rotation is exactly 0/90/180/270; mirror_x mirrors along X.
    nominal (optional) is an SI quantity record matching part nominal kind.
    """
    part_id: str
    reference: str
    origin_um: tuple[int, int]
    rotation: int = 0
    mirror_x: bool = False
    nominal: dict | None = None
    type: Literal["AddComponent"] = "AddComponent"


@dataclass(frozen=True, slots=True)
class MoveComponentCommand:
    """Reposition an existing component; transform may change pose."""
    reference: str
    origin_um: tuple[int, int]
    rotation: int | None = None
    mirror_x: bool | None = None
    type: Literal["MoveComponent"] = "MoveComponent"


@dataclass(frozen=True, slots=True)
class ConnectPinsCommand:
    """Connect two physical pins into an existing declared Net (never merge).

    Both pins must belong to the same declared Net already, or the target
    Net must be explicitly named and the pins must be free (not in another
    net). This command never silently merges two different Nets.
    """
    pins: tuple[tuple[str, str], tuple[str, str]]
    net_name: str | None = None
    type: Literal["ConnectPins"] = "ConnectPins"


@dataclass(frozen=True, slots=True)
class DisconnectPinsCommand:
    """Remove two physical pins from their containing Net.

    If the Net becomes empty, it is dropped; if a pin is not connected, the
    command fails closed.
    """
    pins: tuple[tuple[str, str], tuple[str, str]]
    type: Literal["DisconnectPins"] = "DisconnectPins"


@dataclass(frozen=True, slots=True)
class RouteTwoPinsCommand:
    """Re-route an existing two-contact net between its two physical pins.

    The Net must already exist and contain exactly the two named pins; the
    old conductor path is replaced by a fresh orthogonal route. Fails closed
    when the net is missing, has other members or when no route exists.
    """
    pins: tuple[tuple[str, str], tuple[str, str]]
    type: Literal["RouteTwoPins"] = "RouteTwoPins"


@dataclass(frozen=True, slots=True)
class AttachPinToNetCommand:
    """Attach one free physical pin to an existing declared Net (never merge).

    The Net must already exist; the pin must not belong to any Net. A fresh
    orthogonal branch is routed from the pin to an anchor (endpoint, bend or
    junction) of the existing Net conductor. Fails closed when the net or pin
    is missing, the pin is already connected or no route exists.
    """
    pin: tuple[str, str]
    net_name: str
    type: Literal["AttachPinToNet"] = "AttachPinToNet"


MutationCommand = (
    AddComponentCommand | MoveComponentCommand | ConnectPinsCommand
    | DisconnectPinsCommand | RouteTwoPinsCommand | AttachPinToNetCommand
)


def command_from_dict(payload: dict) -> MutationCommand:
    """Build a validated typed command from an untrusted JSON envelope.

    Accepts exactly the declared field set for each command type; extra or
    missing fields fail closed with ProjectError-like ValueError codes so the
    MCP boundary can translate them. Never evaluates dynamic attributes.
    """
    if not isinstance(payload, dict):
        raise TypeError("Command must be an object")
    kind = payload.get("type")
    allowed = {
        "AddComponent": {"part_id", "reference", "origin_um", "rotation",
                         "mirror_x", "nominal", "type"},
        "MoveComponent": {"reference", "origin_um", "rotation", "mirror_x",
                          "type"},
        "ConnectPins": {"pins", "net_name", "type"},
        "DisconnectPins": {"pins", "type"},
        "RouteTwoPins": {"pins", "type"},
        "AttachPinToNet": {"pin", "net_name", "type"},
    }
    required = {
        "AddComponent": {"part_id", "reference", "origin_um"},
        "MoveComponent": {"reference", "origin_um"},
        "ConnectPins": {"pins"},
        "DisconnectPins": {"pins"},
        "RouteTwoPins": {"pins"},
        "AttachPinToNet": {"pin", "net_name"},
    }
    members = allowed.get(kind)
    if members is None:
        raise ValueError(f"Unknown mutation command type: {kind!r}")
    if not set(payload) <= members:
        raise ValueError(f"Unexpected fields for {kind} command")
    if not required[kind] <= set(payload):
        raise ValueError(f"Missing required fields for {kind} command")
    if kind == "AddComponent":
        origin = payload.get("origin_um")
        if (not isinstance(origin, (list, tuple)) or len(origin) != 2
                or not all(type(coord) is int for coord in origin)):
            raise ValueError("origin_um must be an integer [x, y] pair")
        command = AddComponentCommand(
            part_id=payload["part_id"], reference=payload["reference"],
            origin_um=(origin[0], origin[1]), rotation=payload.get("rotation", 0),
            mirror_x=payload.get("mirror_x", False), nominal=payload.get("nominal"),
        )
    elif kind == "MoveComponent":
        origin = payload["origin_um"]
        if (not isinstance(origin, (list, tuple)) or len(origin) != 2
                or not all(type(coord) is int for coord in origin)):
            raise ValueError("origin_um must be an integer [x, y] pair")
        command = MoveComponentCommand(
            reference=payload["reference"], origin_um=(origin[0], origin[1]),
            rotation=payload.get("rotation"), mirror_x=payload.get("mirror_x"),
        )
    elif kind == "ConnectPins":
        pins = payload["pins"]
        if (not isinstance(pins, (list, tuple)) or len(pins) != 2
                or not all(isinstance(p, (list, tuple)) and len(p) == 2
                           and all(isinstance(s, str) for s in p) for p in pins)):
            raise ValueError("pins must be [[ref,number],[ref,number]]")
        command = ConnectPinsCommand(
            pins=((pins[0][0], pins[0][1]), (pins[1][0], pins[1][1])),
            net_name=payload.get("net_name"),
        )
    elif kind == "AttachPinToNet":
        pin = payload["pin"]
        if (not isinstance(pin, (list, tuple)) or len(pin) != 2
                or not all(isinstance(s, str) for s in pin)):
            raise ValueError("pin must be [ref,number]")
        command = AttachPinToNetCommand(
            pin=(pin[0], pin[1]), net_name=payload["net_name"],
        )
    elif kind in ("DisconnectPins", "RouteTwoPins"):
        pins = payload["pins"]
        if (not isinstance(pins, (list, tuple)) or len(pins) != 2
                or not all(isinstance(p, (list, tuple)) and len(p) == 2
                           and all(isinstance(s, str) for s in p) for p in pins)):
            raise ValueError("pins must be [[ref,number],[ref,number]]")
        if kind == "DisconnectPins":
            command = DisconnectPinsCommand(
                pins=((pins[0][0], pins[0][1]), (pins[1][0], pins[1][1])),
            )
        else:
            command = RouteTwoPinsCommand(
                pins=((pins[0][0], pins[0][1]), (pins[1][0], pins[1][1])),
            )
    validate_mutation_command(command)
    return command


def validate_mutation_command(command: MutationCommand) -> None:
    """Fail fast on malformed command envelopes before any project work."""
    if not isinstance(command, (
            AddComponentCommand, MoveComponentCommand,
            ConnectPinsCommand, DisconnectPinsCommand, RouteTwoPinsCommand,
            AttachPinToNetCommand,
    )):
        raise TypeError("Unknown mutation command")
    if isinstance(command, AddComponentCommand):
        if not isinstance(command.part_id, str) or not command.part_id:
            raise ValueError("part_id must be a non-empty string")
        if not isinstance(command.reference, str) or not command.reference:
            raise ValueError("reference must be a non-empty string")
        _validate_point(command.origin_um)
        if not isinstance(command.rotation, int) or command.rotation not in (0, 90, 180, 270):
            raise ValueError("rotation must be exactly 0, 90, 180 or 270")
        if type(command.mirror_x) is not bool:
            raise ValueError("mirror_x must be a boolean")
        if command.nominal is not None and not isinstance(command.nominal, dict):
            raise ValueError("nominal must be a quantity record or None")
    elif isinstance(command, MoveComponentCommand):
        if not isinstance(command.reference, str) or not command.reference:
            raise ValueError("reference must be a non-empty string")
        _validate_point(command.origin_um)
        if command.rotation is not None and (
            not isinstance(command.rotation, int)
            or command.rotation not in (0, 90, 180, 270)
        ):
            raise ValueError("rotation must be exactly 0, 90, 180 or 270")
        if command.mirror_x is not None and type(command.mirror_x) is not bool:
            raise ValueError("mirror_x must be a boolean")
    elif isinstance(command, (ConnectPinsCommand, DisconnectPinsCommand, RouteTwoPinsCommand)):
        if len(command.pins) != 2:
            raise ValueError("Exactly two physical pins are required")
        for reference, number in command.pins:
            if (not isinstance(reference, str) or not reference
                    or not isinstance(number, str) or not number):
                raise ValueError("Pin must name a component and physical pin")
        if isinstance(command, ConnectPinsCommand) and command.net_name is not None and (
            not isinstance(command.net_name, str) or not command.net_name
        ):
            raise ValueError("net_name must be a non-empty string or None")
    elif isinstance(command, AttachPinToNetCommand):
        if len(command.pin) != 2:
            raise ValueError("Pin must name a component and physical pin")
        for value in command.pin:
            if not isinstance(value, str) or not value:
                raise ValueError("Pin must name a component and physical pin")
        if not isinstance(command.net_name, str) or not command.net_name:
            raise ValueError("net_name must be a non-empty string")


def _validate_point(point: tuple[int, int]) -> None:
    if (not isinstance(point, (tuple, list)) or len(point) != 2
            or not all(isinstance(coord, int) for coord in point)):
        raise ValueError("origin_um must be an integer [x, y] pair")