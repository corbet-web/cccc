"""MCP tools over the CLI's validated catalogue, with no repository writes."""

import copy
import difflib
import hashlib
import io
import json
from typing import Any

import jmespath
from jsonschema import ValidationError
from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from ruamel.yaml import YAML

from cccc.cli import load, parse_yaml, query_devices, schema_value, selected_devices, validate_data
from cccc.prices import load_prices


def yaml_text(device):
    output = io.StringIO()
    yaml = YAML(typ="safe", pure=True)
    yaml.default_flow_style = False
    yaml.representer.add_representer(str, lambda representer, value: representer.represent_scalar(
        "tag:yaml.org,2002:str", value, style='"'))
    yaml.dump(device, output)
    return output.getvalue()


def checked_contribution(data, device):
    if not isinstance(device, dict):
        raise ValueError("Contribution must be one device object")
    # Validate the object before using its id as a filename or replacing a record.
    candidate = copy.deepcopy(data)
    candidate["devices"] = [device]
    validate_data(candidate)
    return device


def create_server(source="https://cccc.corbet.ch", prices_source=None):
    """Freeze one validated revision for this connection; reconnect to refresh."""
    provenance = {}
    data = load(source, provenance)
    provenance["content_sha256"] = hashlib.sha256(
        json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    ).hexdigest()
    server = MCPServer(
        "cccc", instructions=(
            "Capture hardware evidence catalogue. Cite source URLs, observation dates and provenance. "
            "Unknown is not unsupported; claims are not measurements. Query all capture constraints "
            "within one mode and all price constraints within one offer. Catalogue offers are historical. "
            "Price-source observations retain actual dates; no freshness policy is inferred. "
            "Contribution tools only draft and validate; submission uses Git."
        ), website_url="https://cccc.corbet.ch",
    )
    readonly = ToolAnnotations(read_only_hint=True, destructive_hint=False, idempotent_hint=True, open_world_hint=False)
    price_readonly = ToolAnnotations(read_only_hint=True, destructive_hint=False, idempotent_hint=True,
                                     open_world_hint=prices_source is not None)

    def records(device_ids):
        if not device_ids:
            raise ToolError("Supply at least one device id")
        try:
            return selected_devices(data, device_ids)
        except ValueError as error:
            raise ToolError(str(error)) from error

    @server.tool(annotations=readonly)
    def catalogue_info() -> dict[str, Any]:
        """Return catalogue dates, provenance and the authoritative contribution schema."""
        return {"metadata": data["metadata"], "records": len(data["devices"]),
                "provenance": provenance, "schema": schema_value()}

    @server.tool(annotations=readonly)
    def search_devices(query: str = "@") -> dict[str, Any]:
        """Run a local JMESPath expression over original devices, exactly like cccc list --query.

        Use a nested capture_modes predicate for simultaneous mode requirements. Search text can
        contain negated claims; it does not establish support. Return full records to inspect sources.
        """
        try:
            result = query_devices(data, query)
        except jmespath.exceptions.JMESPathError as error:
            raise ToolError(str(error)) from error
        return {"result": result, "provenance": provenance}

    @server.tool(annotations=readonly)
    def get_device(device_id: str) -> dict[str, Any]:
        """Return every recorded field, source, mode and offer for an exact device id."""
        return {"device": records([device_id])[0], "provenance": provenance}

    @server.tool(annotations=readonly)
    def compare_devices(device_ids: list[str]) -> dict[str, Any]:
        """Return full devices in request order, preserving evidence and unknown values."""
        return {"devices": records(device_ids), "provenance": provenance}

    @server.tool(annotations=price_readonly)
    def get_prices(device_ids: list[str]) -> dict[str, Any]:
        """Read configured price observations, or historical catalogue offers with explicit fallback.

        Preserve dates, currency, ranges, shipping and tax. No freshness policy is assumed:
        origin=live alone does not mean current. Never mix offers or invent a landed cost.
        """
        devices = records(device_ids)
        price_error = None
        if prices_source is not None:
            try:
                snapshot = load_prices(prices_source, {device["id"] for device in data["devices"]})
                observations = [item for item in snapshot["observations"] if item["device_id"] in device_ids]
                return {"observations": observations, "price_service_available": True,
                        "live_prices_available": any(item["origin"] == "live" for item in observations),
                        "price_source": prices_source, "generated_at": snapshot["generated_at"],
                        "provenance": provenance}
            except Exception as error:
                price_error = str(error)
        observations = [{"observation_id": f"{device['id']}:legacy:{index + 1}",
                         "offer_id": f"{device['id']}:legacy:{index + 1}", "device_id": device["id"],
                         "origin": "historical", "availability": "unknown",
                         "observed_at": offer["checked_at"], "offer": offer}
                        for device in devices for index, offer in enumerate(device.get("offers", []))]
        return {"observations": observations, "live_prices_available": False,
                "price_service_available": False, "price_service_error": price_error,
                "price_source": prices_source, "generated_at": None, "provenance": provenance}

    @server.tool(annotations=readonly)
    def draft_contribution(device: dict[str, Any]) -> dict[str, Any]:
        """Validate a complete device object and return YAML plus a diff; write or submit nothing.

        An existing id replaces that device in the draft; a new id proposes a new file. Preserve
        unrelated evidence yourself. Validation checks structure and references, not claim truth.
        """
        try:
            checked_contribution(data, device)
        except (ValueError, ValidationError) as error:
            raise ToolError(str(error)) from error
        original = next((item for item in data["devices"] if item["id"] == device["id"]), None)
        path = f"data/devices/{device['id']}.yaml"
        text = yaml_text(device)
        diff = "".join(difflib.unified_diff(
            yaml_text(original).splitlines(keepends=True) if original else [], text.splitlines(keepends=True),
            fromfile=f"a/{path}" if original else "/dev/null", tofile=f"b/{path}",
        ))
        return {"valid": True, "path": path, "yaml": text, "diff": diff,
                "operation": "replace" if original else "add", "provenance": provenance}

    @server.tool(annotations=readonly)
    def validate_contribution(yaml_text: str) -> dict[str, Any]:
        """Check one device YAML using repository validation; no writes or claim verification."""
        try:
            device = checked_contribution(data, parse_yaml(yaml_text))
        except Exception as error:
            return {"valid": False, "errors": [str(error)], "provenance": provenance}
        return {"valid": True, "errors": [], "device": device,
                "path": f"data/devices/{device['id']}.yaml", "provenance": provenance}

    return server
