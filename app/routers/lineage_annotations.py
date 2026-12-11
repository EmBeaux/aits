"""Human-readable projections over immutable Frontera lineage records.

The annotations are read-time hints. They never enter an LT or DUT hash and do
not claim that a record from a peer run belongs to a packet's causal graph.
"""

import json
import re
from typing import Any

from pydantic import BaseModel

from ..models import DataUniqueTag, LineageTag

_PACKET = re.compile(r"\b(?:packet|task|fit|repair|review|merge|gate)[\s:#-]*(\d{3})\b", re.I)
_LEADING_PACKET = re.compile(r"^(?:RETROSPECTIVE:\s*)?(\d{3})(?:/(\d{3}))?\b", re.I)
_PAIR_PACKET = re.compile(r"\b(\d{3})/(\d{3})\b")
_SECRET = re.compile(r"(?i)(?:bearer\s+|(?:api[_-]?key|token|password)\s*[=:]\s*)\S+|sk-[\w-]+")


class RecordAnnotation(BaseModel):
    summary: str
    packets: list[str]


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ""


def _short(value: str, limit: int = 180) -> str:
    clean = _SECRET.sub("[redacted]", " ".join(value.split()))
    return clean if len(clean) <= limit else clean[: limit - 1].rstrip() + "…"


def _command(value: Any) -> str:
    if isinstance(value, list):
        return " ".join(str(part) for part in value)
    return _text(value)


def _payload(row: DataUniqueTag) -> dict[str, Any]:
    try:
        parsed = json.loads(row.agent_output)
    except (TypeError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _packets(details: dict[str, Any], row: DataUniqueTag) -> list[str]:
    found = {key for key in row.business_object_keys if re.fullmatch(r"\d{3}", key)}
    for key in ("packet", "packets", "task", "task_id"):
        value = details.get(key, "")
        for part in value if isinstance(value, list) else re.split(r"[/, ]+", str(value)):
            if re.fullmatch(r"\d{3}", str(part)):
                found.add(str(part))
    for key in ("summary", "subject", "what", "event"):
        value = _text(details.get(key))
        found.update(_PACKET.findall(value))
        found.update(part for pair in _LEADING_PACKET.findall(value) for part in pair if part)
        found.update(part for pair in _PAIR_PACKET.findall(value) for part in pair)
    return sorted(found)


def annotation_for(node: LineageTag, row: DataUniqueTag) -> RecordAnnotation:
    details = _payload(row)
    kind = node.transformation
    summary = _text(details.get("summary")) or _text(details.get("subject"))
    if not summary and kind == "tool_call":
        tool = _text(details.get("tool")) or "tool"
        arguments = details.get("arguments")
        if isinstance(arguments, str):
            try:
                arguments = json.loads(arguments)
            except ValueError:
                arguments = {}
        if not isinstance(arguments, dict):
            arguments = {}
        command = _command(arguments.get("command"))
        path = _text(arguments.get("path") or arguments.get("file_path"))
        if command:
            summary = f"Run {command}"
        elif path:
            summary = f"{tool.replace('_', ' ').capitalize()} {path}"
        else:
            summary = f"{tool.replace('_', ' ').capitalize()} {details.get('phase', 'call')}"
        if details.get("phase") == "result" and details.get("status"):
            summary += f" · {details['status']}"
    elif not summary and kind in {"command_exec", "test_run"}:
        summary = f"Run {_command(details.get('command'))}".strip()
        if details.get("exit_code") is not None:
            summary += f" · exit {details['exit_code']}"
        counts = details.get("counts") or {}
        if kind == "test_run" and counts:
            summary += f" · {counts.get('PASS', 0)} passed, {counts.get('FAIL', 0)} failed"
    elif not summary and kind == "file_write":
        summary = f"Wrote {_text(details.get('path'))}".strip()
    elif not summary and kind == "harness_notice":
        summary = f"{_text(details.get('event')).replace('-', ' ').capitalize()}: {_text(details.get('packet'))}".strip(": ")
    elif not summary and kind == "review_verdict":
        summary = f"Review verdict: {_text(details.get('verdict') or details.get('outcome'))}".strip()
    if not summary:
        summary = kind.replace("_", " ").capitalize()
    return RecordAnnotation(summary=_short(summary), packets=_packets(details, row))
