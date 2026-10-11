"""Read a published catalogue revision or the authoritative repository files."""

import csv
import hashlib
import io
import json
import math
import re
from datetime import date, datetime
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen

import jmespath
import typer
from jsonschema import Draft202012Validator, ValidationError
from ruamel.yaml import YAML
from ruamel.yaml.tokens import AliasToken, AnchorToken

app = typer.Typer(no_args_is_help=True, help="Capture Card Comparison Catalogue. JSON output by default.")
source_option = typer.Option("https://cccc.corbet.ch", "--source", help="Site URL, JSON snapshot, or repository data directory.")


def emit(value):
    typer.echo(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False))


def fetch(url):
    with urlopen(Request(url, headers={"User-Agent": "cccc/0.1.0"}), timeout=20) as response:
        return response.read()


def reject_constant(value):
    raise ValueError(f"Nonfinite JSON number: {value}")


def json_value(raw):
    return json.loads(raw, parse_constant=reject_constant)


def json_numbers(value, path="catalogue"):
    if isinstance(value, dict):
        for key, item in value.items():
            json_numbers(item, f"{path}.{key}")
    elif isinstance(value, list):
        for index, item in enumerate(value):
            json_numbers(item, f"{path}[{index}]")
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        if not math.isfinite(value) or value == int(value) and abs(value) > 9007199254740991:
            raise ValueError(f"{path}: nonfinite or unsafe number; quote identifiers")
    elif value is not None and not isinstance(value, (str, bool, int, float)):
        raise ValueError(f"{path}: expected JSON-compatible values; quote dates and identifiers")


def http_url(value, label):
    url = urlsplit(value)
    if url.scheme not in ("http", "https") or not url.hostname or any(char.isspace() for char in value):
        raise ValueError(f"{label}: expected a valid HTTP(S) URL")


def evidence_links(data):
    for device in data["devices"]:
        refs = {source["url"] for source in device["sources"]}
        for ref in refs:
            http_url(ref, f"{device['id']} source")
        for name, records in (("capture_modes", device["specs"].get("capture_modes", [])),
                              ("offers", device["offers"]), ("hdcp_claims", device["hdcp_claims"]),
                              ("chipset_claims", device["chipset_claims"])):
            for record in records:
                ref = record["url"] if name == "offers" else record["source_url"]
                if ref not in refs:
                    raise ValueError(f"{device['id']} {name}: URL absent from device sources: {ref}")
                if name == "offers":
                    if (record.get("amount") is not None or record.get("amount_max") is not None) and not record.get("currency"):
                        raise ValueError(f"{device['id']}: priced offer needs currency")
                    if record.get("amount") is not None and record.get("amount_max") is not None and record["amount_max"] < record["amount"]:
                        raise ValueError(f"{device['id']}: reversed price range")
                    checked = record["checked_at"]
                    try:
                        datetime.fromisoformat(checked) if "T" in checked else date.fromisoformat(checked)
                    except ValueError as error:
                        raise ValueError(f"{device['id']}: offer needs a valid checked_at date") from error
    for supplier in data["suppliers"]:
        if supplier.get("url"):
            http_url(supplier["url"], supplier["name"])
        for source in supplier.get("sources", []):
            http_url(source if isinstance(source, str) else source["url"], supplier["name"])


def manifest_data(source, manifest):
    if manifest.get("schema_version") != 1:
        raise ValueError("Unsupported catalogue schema version")
    dataset_url = urljoin(source, manifest["dataset_url"])
    if (urlsplit(dataset_url).scheme, urlsplit(dataset_url).netloc) != (urlsplit(source).scheme, urlsplit(source).netloc):
        raise ValueError("Snapshot URL must use the catalogue's origin")
    raw = fetch(dataset_url)
    if hashlib.sha256(raw).hexdigest() != manifest["dataset_sha256"]:
        raise ValueError("Snapshot does not match the manifest's SHA-256")
    return json_value(raw)


def yaml_value(path):
    text = path.read_text(encoding="utf-8")
    yaml = YAML(typ="safe", pure=True)
    yaml.allow_duplicate_keys = False
    # Match the repository's YAML 1.2 core interpretation of plain dates.
    for rules in yaml.resolver.versioned_resolver.values():
        rules[:] = [(tag, pattern) for tag, pattern in rules if tag != "tag:yaml.org,2002:timestamp"]
    if any(isinstance(token, (AliasToken, AnchorToken)) for token in yaml.scan(text)):
        raise ValueError(f"{path}: anchors and aliases are not supported")
    return yaml.load(text)


def load(source):
    """Keep raw values intact; validation must never normalize evidence away."""
    path = Path(source)
    if path.is_dir():
        device_directory = path / "devices"
        if not device_directory.is_dir():
            raise ValueError(f"{device_directory}: required devices directory is missing")
        devices = []
        for file in sorted(file for file in device_directory.iterdir() if file.suffix in (".yaml", ".yml")):
            record = yaml_value(file)
            if not isinstance(record, dict) or record.get("id") != file.stem:
                raise ValueError(f"{file}: filename must match the device id")
            devices.append(record)
        data = {"metadata": yaml_value(path / "metadata.yaml"), "devices": devices,
                "suppliers": yaml_value(path / "suppliers.yaml"), "search_log": yaml_value(path / "search-log.yaml")}
    elif path.is_file():
        data = json_value(path.read_bytes())
    elif urlsplit(source).scheme in ("http", "https"):
        if urlsplit(source).path.endswith(".json"):
            raw = fetch(source)
            digest = re.fullmatch(r"([0-9a-f]{64})\.json", urlsplit(source).path.rsplit("/", 1)[-1])
            if digest and hashlib.sha256(raw).hexdigest() != digest[1]:
                raise ValueError("Snapshot does not match the SHA-256 in its filename")
            payload = json_value(raw)
            data = payload if "devices" in payload else manifest_data(source, payload)
        else:
            manifest_url = source.rstrip("/") + "/api/v1/manifest.json"
            data = manifest_data(manifest_url, json_value(fetch(manifest_url)))
    else:
        raise ValueError(f"Catalogue source not found: {source}")
    schema = json.loads(Path(__file__).with_name("schema.json").read_text(encoding="utf-8"))
    Draft202012Validator(schema).validate(data)
    json_numbers(data)
    ids = [device["id"] for device in data["devices"]]
    if len(ids) != len(set(ids)):
        raise ValueError("Duplicate device ids")
    evidence_links(data)
    return data


def catalogue(source):
    try:
        return load(source)
    except ValidationError as error:
        field = ".".join(map(str, error.absolute_path)) or "catalogue"
        typer.echo(f"Invalid catalogue at {field}: {error.message}", err=True)
        raise typer.Exit(1) from error
    except Exception as error:
        typer.echo(f"Cannot read catalogue: {error}", err=True)
        raise typer.Exit(1) from error


@app.command("list")
def list_devices(source: str = source_option, query: str = typer.Option("@", help="JMESPath expression over the device array."), table: bool = typer.Option(False, "--table", help="Render a human-readable table instead of JSON.")):
    """List devices; evaluate queries locally against their actual records."""
    try:
        result = jmespath.search(query, catalogue(source)["devices"])
    except jmespath.exceptions.JMESPathError as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(2) from error
    if table:
        from rich.console import Console
        from rich.table import Table
        if not isinstance(result, list) or not all(isinstance(row, dict) for row in result):
            raise typer.BadParameter("Table output requires a query returning device objects")
        output = Table("ID", "Brand", "Model", "Research status")
        for record in result:
            output.add_row(*(str(record.get(field, "")) for field in ("id", "brand", "model", "research_status")))
        Console().print(output)
    else:
        emit(result)


@app.command()
def show(device_id: str, source: str = source_option):
    """Show every recorded field, offer and source for one device."""
    record = next((device for device in catalogue(source)["devices"] if device["id"] == device_id), None)
    if record is None:
        raise typer.BadParameter(f"Unknown device id: {device_id}")
    emit(record)


@app.command()
def compare(device_ids: list[str] = typer.Argument(...), source: str = source_option):
    """Return selected devices in argument order for local comparison."""
    records = {device["id"]: device for device in catalogue(source)["devices"]}
    for device_id in device_ids:
        if device_id not in records:
            raise typer.BadParameter(f"Unknown device id: {device_id}")
    emit([records[device_id] for device_id in device_ids])


@app.command()
def export(source: str = source_option, format: str = typer.Option("json", help="json or csv.")):
    """Export the full catalogue, or a CSV with lossless per-device JSON."""
    data = catalogue(source)
    if format == "json":
        emit(data)
    elif format == "csv":
        output = io.StringIO(newline="")
        writer = csv.writer(output)
        fields = ("id", "brand", "model", "category", "research_status")
        writer.writerow((*fields, "details_json"))
        for device in data["devices"]:
            values = [str(device.get(field, "")) for field in fields]
            values = ["'" + value if value.startswith(("=", "+", "-", "@")) else value for value in values]
            writer.writerow((*values, json.dumps(device, ensure_ascii=False, allow_nan=False)))
        typer.echo(output.getvalue(), nl=False)
    else:
        raise typer.BadParameter("Format must be json or csv")


@app.command()
def schema():
    """Print the structural schema shared by the CLI and repository tooling."""
    emit(json.loads(Path(__file__).with_name("schema.json").read_text(encoding="utf-8")))


@app.command()
def validate(source: str = source_option):
    """Check syntax, schema, ids, evidence references and price/date constraints."""
    data = catalogue(source)
    emit({"valid": True, "devices": len(data["devices"]), "suppliers": len(data["suppliers"])})


if __name__ == "__main__":
    app()
