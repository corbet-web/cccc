"""Read price observations without deriving freshness or modifying catalogue offers."""

import copy
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator, ValidationError

from cccc.cli import fetch, http_url, json_numbers, json_value, schema_value


def observation_date(value):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?", value):
        raise ValueError("Price observation dates must be ISO dates or UTC timestamps")
    datetime.fromisoformat(value.replace("Z", "+00:00"))


def price_url(value, label):
    http_url(value, label)
    if urlsplit(value).username is not None or urlsplit(value).password is not None:
        raise ValueError(f"{label}: URL must not contain credentials")


def load_prices(source, known_ids, now=None):
    """Validate latest observations and return only fields permitted for public display."""
    path = Path(source)
    raw = path.read_bytes() if path.is_file() else fetch(source)
    snapshot = json_value(raw)
    offer_schema = schema_value()["$defs"]["offer"]
    # The separate observed_at field dates an observation; checked_at is optional here.
    offer_schema["required"] = ["seller"]
    # Price-service evidence may use source_url without a merchant URL and supports ranges.
    offer_schema["properties"]["url"]["type"] = ["string", "null"]
    offer_schema["properties"]["price_type"] = {"type": ["string", "null"]}
    identity = {"type": "string", "pattern": "^[A-Za-z0-9:_./-]{1,240}$"}
    url = {"type": "string", "pattern": "^https?://", "minLength": 8}
    nonempty = {"type": "string", "minLength": 1}
    observation = {
        "type": "object",
        "required": ["observation_id", "offer_id", "device_id", "observed_at", "origin", "availability", "offer"],
        "properties": {
            "observation_id": identity, "offer_id": identity, "device_id": identity,
            "observed_at": nonempty, "origin": {"enum": ["live", "historical"]},
            "availability": {"enum": ["available", "unavailable", "unknown"]},
            "offer": offer_schema, "source_url": url, "merchant_url": url, "region": nonempty,
            "access": {"enum": ["public", "manual", "licensed_feed", "authenticated_api"]},
            "source_policy": {"type": "object", "required": ["public_display_allowed", "history_allowed", "expires_at"],
                              "properties": {"public_display_allowed": {"type": "boolean"},
                                             "history_allowed": {"type": "boolean"},
                                             "expires_at": {"type": ["string", "null"]}}},
            "affiliate": {"type": "object", "required": ["outbound_url", "network", "region", "participation_verified_at"],
                          "properties": {"outbound_url": url, "network": nonempty, "region": nonempty,
                                         "participation_verified_at": nonempty}},
        },
        "allOf": [{"if": {"required": ["access"], "properties": {"access": {"enum": ["licensed_feed", "authenticated_api"]}}},
                   "then": {"required": ["source_policy"]}}],
    }
    try:
        Draft202012Validator({"type": "object", "required": ["schema_version", "generated_at", "observations"],
                             "properties": {"schema_version": {"type": "integer", "const": 1}, "generated_at": nonempty,
                                            "observations": {"type": "array", "items": observation}}}).validate(snapshot)
    except ValidationError as error:
        field = ".".join(map(str, error.absolute_path)) or "prices"
        # JSON Schema's full exception includes the rejected private payload.
        raise ValueError(f"Invalid price source at {field}: {error.validator} validation failed") from error
    json_numbers(snapshot, "prices")
    observation_date(snapshot["generated_at"])
    seen = set()
    offers = set()
    for item in snapshot["observations"]:
        if item["device_id"] not in known_ids:
            raise ValueError("Unknown device in price source")
        if item["observation_id"] in seen:
            raise ValueError("Duplicate price observation")
        seen.add(item["observation_id"])
        if item["offer_id"] in offers:
            raise ValueError("Latest price source must contain only one observation per offer")
        offers.add(item["offer_id"])
        observation_date(item["observed_at"])
        policy = item.get("source_policy")
        if policy is not None and policy["expires_at"] is not None:
            observation_date(policy["expires_at"])
            if "T" not in policy["expires_at"]:
                raise ValueError("Source policy expiry must be a UTC timestamp or null")
        offer = item["offer"]
        evidence_url = item.get("source_url") or offer.get("url")
        if not evidence_url:
            raise ValueError("Price observation needs a source URL")
        price_url(evidence_url, "source URL")
        if offer.get("url") is not None:
            price_url(offer["url"], "offer URL")
        if not offer["seller"].strip():
            raise ValueError("Price observation needs a seller")
        if offer.get("checked_at") is not None:
            observation_date(offer["checked_at"])
        if offer.get("amount_max") is not None and (offer.get("amount") is None or offer["amount_max"] < offer["amount"]):
            raise ValueError("Invalid price range")
        if offer.get("amount") is not None and (not offer.get("currency") or not offer["currency"].strip()):
            raise ValueError("Priced offer needs native currency")
        for field in ("source_url", "merchant_url"):
            if field in item:
                price_url(item[field], field)
        if "region" in item and not item["region"].strip():
            raise ValueError("Price region must not be blank")
        if "affiliate" in item:
            affiliate = item["affiliate"]
            price_url(affiliate["outbound_url"], "affiliate URL")
            if not affiliate["network"].strip() or not affiliate["region"].strip():
                raise ValueError("Affiliate network and region must not be blank")
            observation_date(affiliate["participation_verified_at"])
    timestamp = now if now is not None else datetime.now(timezone.utc)
    public = []
    for item in snapshot["observations"]:
        policy = item.get("source_policy")
        if policy is not None:
            historical = item["origin"] == "historical" or item["offer"].get("price_type") == "historic"
            expired = policy["expires_at"] is not None and timestamp >= datetime.fromisoformat(policy["expires_at"].replace("Z", "+00:00"))
            if not policy["public_display_allowed"] or historical and not policy["history_allowed"] or expired:
                continue
            if not policy["history_allowed"] and "price_history" in item["offer"]:
                item = copy.deepcopy(item)
                del item["offer"]["price_history"]
        public.append(item)
    return {**snapshot, "observations": public}
