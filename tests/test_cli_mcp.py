"""Exercise the installed CLI's MCP handshake and tools over real stdio."""

import copy
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

from mcp import Client, StdioServerParameters

from cccc.cli import load
from cccc.prices import load_prices

ROOT = Path(__file__).resolve().parents[1]


class PriceReadTests(unittest.TestCase):
    def test_price_evidence_url_without_merchant_url_and_range_prices_remain_valid(self):
        data = load(str(ROOT / "data"))
        device = next(item for item in data["devices"] if item["id"] == "ezcap-401")
        offer = copy.deepcopy(device["offers"][0])
        source_url = offer.pop("url")
        offer.update(amount=200, amount_max=300, price_type="range")
        observation = {"observation_id": "range-observation", "offer_id": "range-offer", "device_id": device["id"],
                       "observed_at": "2026-10-10", "origin": "live", "availability": "unknown",
                       "source_url": source_url, "offer": offer}
        snapshot = {"schema_version": 1, "generated_at": "2026-10-11T00:00:00Z", "observations": [observation]}
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "prices.json"
            source.write_text(json.dumps(snapshot))
            self.assertEqual(load_prices(str(source), {device["id"]}), snapshot)
            observation.pop("source_url")
            source.write_text(json.dumps(snapshot))
            with self.assertRaisesRegex(ValueError, "source URL"):
                load_prices(str(source), {device["id"]})

    def test_price_source_permissions_expiry_and_history_are_enforced_before_returning_data(self):
        data = load(str(ROOT / "data"))
        device = next(item for item in data["devices"] if item["id"] == "ezcap-401")
        base = {"observation_id": "permission-test", "offer_id": "permission-offer", "device_id": device["id"],
                "observed_at": "2026-10-10", "origin": "live", "availability": "unknown",
                "access": "authenticated_api", "offer": copy.deepcopy(device["offers"][0])}
        base["offer"]["price_history"] = [{"private_evidence": "DO_NOT_PUBLISH"}]
        policy = {"public_display_allowed": True, "history_allowed": False, "expires_at": None}
        snapshot = {"schema_version": 1, "generated_at": "2026-10-11T00:00:00Z", "observations": [base]}
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "prices.json"
            source.write_text(json.dumps(snapshot))
            with self.assertRaises(ValueError) as error:
                load_prices(str(source), {device["id"]})
            self.assertNotIn("DO_NOT_PUBLISH", str(error.exception))
            base["source_policy"] = policy
            source.write_text(json.dumps(snapshot))
            result = load_prices(str(source), {device["id"]})
            self.assertEqual(len(result["observations"]), 1)
            self.assertNotIn("price_history", result["observations"][0]["offer"])
            self.assertIn("DO_NOT_PUBLISH", source.read_text())
            for changes in ({"public_display_allowed": False}, {"expires_at": "2000-01-01T00:00:00Z"}):
                with self.subTest(changes=changes):
                    base["source_policy"] = {**policy, **changes}
                    source.write_text(json.dumps(snapshot))
                    self.assertEqual(load_prices(str(source), {device["id"]})["observations"], [])
            base["source_policy"] = policy
            for origin, price_type in (("historical", "fixed"), ("live", "historic")):
                base["origin"] = origin
                base["offer"]["price_type"] = price_type
                source.write_text(json.dumps(snapshot))
                self.assertEqual(load_prices(str(source), {device["id"]})["observations"], [])
            for bad_policy in (None, {**policy, "expires_at": "2030-01-01"},
                               {**policy, "history_allowed": "false"}):
                base["source_policy"] = bad_policy
                source.write_text(json.dumps(snapshot))
                with self.assertRaises(ValueError) as error:
                    load_prices(str(source), {device["id"]})
                self.assertNotIn("DO_NOT_PUBLISH", str(error.exception))

    def test_price_reads_reject_invalid_evidence_instead_of_silently_repairing_it(self):
        data = load(str(ROOT / "data"))
        device = next(item for item in data["devices"] if item["id"] == "ezcap-401")
        observation = {"observation_id": "test-observation", "offer_id": "test-offer",
                       "device_id": device["id"], "observed_at": "2026-10-10", "origin": "live",
                       "availability": "unknown", "offer": device["offers"][0]}
        snapshot = {"schema_version": 1, "generated_at": "2026-10-11T00:00:00Z", "observations": [observation]}
        mutations = (
            ("schema", lambda value: value.update(schema_version=2)),
            ("boolean schema", lambda value: value.update(schema_version=True)),
            ("missing observation date", lambda value: value["observations"][0].update(observed_at=None)),
            ("impossible date", lambda value: value["observations"][0].update(observed_at="2026-02-30")),
            ("bad URL", lambda value: value["observations"][0]["offer"].update(url="file:///tmp/offer")),
            ("URL credentials", lambda value: value["observations"][0]["offer"].update(url="https://user:password@example.com")),
            ("missing currency", lambda value: value["observations"][0]["offer"].update(currency=None)),
            ("reversed range", lambda value: value["observations"][0]["offer"].update(amount_max=1)),
            ("unsafe amount", lambda value: value["observations"][0]["offer"].update(amount=9007199254740992)),
            ("duplicate", lambda value: value["observations"].append(copy.deepcopy(value["observations"][0]))),
            ("invalid affiliate", lambda value: value["observations"][0].update(affiliate={"outbound_url": "https://example.com"})),
            ("invalid source URL", lambda value: value["observations"][0].update(source_url="not a URL")),
        )
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "prices.json"
            source.write_text(json.dumps(snapshot))
            self.assertEqual(load_prices(str(source), {device["id"]}), snapshot)
            for label, mutate in mutations:
                with self.subTest(label=label):
                    value = copy.deepcopy(snapshot)
                    mutate(value)
                    source.write_text(json.dumps(value))
                    with self.assertRaises(Exception):
                        load_prices(str(source), {device["id"]})


class MCPTransportTests(unittest.IsolatedAsyncioTestCase):
    async def test_stdio_tools_preserve_evidence_and_validate_drafts_without_writes(self):
        data = load(str(ROOT / "data"))
        expected = next(device for device in data["devices"] if device["id"] == "ezcap-401")
        original = (ROOT / "data/devices/ezcap-401.yaml").read_bytes()
        parameters = StdioServerParameters(
            command=sys.executable,
            args=["-m", "cccc.cli", "mcp", "--source", str(ROOT / "data")],
            env={**os.environ, "PYTHONPATH": str(ROOT / "cli")},
        )
        async with Client(parameters, read_timeout_seconds=10) as client:
            tools = {tool.name: tool for tool in (await client.list_tools()).tools}
            self.assertEqual(set(tools), {"catalogue_info", "search_devices", "get_device",
                                         "compare_devices", "get_prices", "draft_contribution",
                                         "validate_contribution"})
            self.assertTrue(all(tool.annotations.read_only_hint for tool in tools.values()))

            async def call(name, arguments=None):
                result = await client.call_tool(name, arguments or {})
                self.assertFalse(result.is_error, result.content)
                return result.structured_content

            info = await call("catalogue_info")
            self.assertEqual(info["records"], len(data["devices"]))
            self.assertEqual(info["metadata"], data["metadata"])
            self.assertIsNone(info["provenance"]["source_revision"])
            self.assertEqual((await call("get_device", {"device_id": "ezcap-401"}))["device"], expected)
            selected = await call("compare_devices", {"device_ids": ["ezcap-406", "ezcap-401"]})
            self.assertEqual([device["id"] for device in selected["devices"]], ["ezcap-406", "ezcap-401"])
            query = "[?id=='ezcap-401'].specs.capture_modes[] | [?fps >= `60` && format=='P010']"
            self.assertEqual((await call("search_devices", {"query": query}))["result"], [])
            prices = await call("get_prices", {"device_ids": ["ezcap-401"]})
            self.assertEqual([item["offer"] for item in prices["observations"]], expected["offers"])
            self.assertTrue(all(item["origin"] == "historical" for item in prices["observations"]))
            self.assertFalse(prices["live_prices_available"])

            candidate = copy.deepcopy(expected)
            candidate["notes"].append("Preserve the existing unknown codec and all cited evidence.")
            draft = await call("draft_contribution", {"device": candidate})
            self.assertEqual(draft["path"], "data/devices/ezcap-401.yaml")
            self.assertIn("Preserve the existing unknown codec", draft["diff"])
            valid = await call("validate_contribution", {"yaml_text": draft["yaml"]})
            self.assertTrue(valid["valid"])
            self.assertEqual(valid["device"], candidate)
            candidate["offers"][0]["url"] = "https://example.com/uncited"
            bad = await client.call_tool("draft_contribution", {"device": candidate})
            self.assertTrue(bad.is_error)
            self.assertIn("absent from device sources", str(bad.content))
            for text in ("id: a\nid: b\n", "id: &ref value\nmodel: *ref\n", "!!python/object:builtins.str {}"):
                invalid = await call("validate_contribution", {"yaml_text": text})
                self.assertFalse(invalid["valid"])
                self.assertTrue(invalid["errors"])
            for name, arguments in (("get_device", {"device_id": "missing"}),
                                    ("compare_devices", {"device_ids": ["ezcap-401", "missing"]}),
                                    ("search_devices", {"query": "[?"})):
                self.assertTrue((await client.call_tool(name, arguments)).is_error)
            self.assertEqual((await call("get_device", {"device_id": "ezcap-401"}))["device"], expected)
        self.assertEqual((ROOT / "data/devices/ezcap-401.yaml").read_bytes(), original)

    async def test_configured_price_reads_preserve_dates_and_fall_back_explicitly_on_failure(self):
        data = load(str(ROOT / "data"))
        device = next(item for item in data["devices"] if item["id"] == "ezcap-401")
        observation = {"observation_id": "test-observation", "offer_id": "ezcap-401:legacy:1",
                       "device_id": "ezcap-401", "observed_at": "2026-10-10", "origin": "live",
                       "availability": "unknown", "offer": copy.deepcopy(device["offers"][0])}
        snapshot = {"schema_version": 1, "generated_at": "2026-10-11T00:00:00Z", "observations": [observation]}
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "prices.json"
            source.write_text(json.dumps(snapshot))
            parameters = StdioServerParameters(
                command=sys.executable,
                args=["-m", "cccc.cli", "mcp", "--source", str(ROOT / "data"), "--prices-source", str(source)],
                env={**os.environ, "PYTHONPATH": str(ROOT / "cli")},
            )
            # The legacy handshake verifies compatibility with existing MCP hosts.
            async with Client(parameters, mode="legacy", read_timeout_seconds=10) as client:
                result = await client.call_tool("get_prices", {"device_ids": ["ezcap-401"]})
                self.assertFalse(result.is_error, result.content)
                prices = result.structured_content
                self.assertTrue(prices["price_service_available"])
                self.assertEqual(prices["observations"], [observation])
                self.assertEqual(prices["generated_at"], snapshot["generated_at"])
                self.assertNotIn("price_status", prices["observations"][0])
                snapshot["observations"][0]["access"] = "authenticated_api"
                snapshot["observations"][0]["source_policy"] = {
                    "public_display_allowed": False, "history_allowed": False, "expires_at": None}
                snapshot["observations"][0]["offer"]["price_history"] = ["DO_NOT_PUBLISH"]
                source.write_text(json.dumps(snapshot))
                result = await client.call_tool("get_prices", {"device_ids": ["ezcap-401"]})
                self.assertFalse(result.is_error)
                self.assertTrue(result.structured_content["price_service_available"])
                self.assertEqual(result.structured_content["observations"], [])
                self.assertNotIn("DO_NOT_PUBLISH", str(result.content))
                snapshot["observations"][0]["device_id"] = "unlisted-device"
                source.write_text(json.dumps(snapshot))
                result = await client.call_tool("get_prices", {"device_ids": ["ezcap-401"]})
                self.assertFalse(result.is_error, result.content)
                self.assertFalse(result.structured_content["price_service_available"])
                self.assertIn("Unknown device", result.structured_content["price_service_error"])
                source.unlink()
                result = await client.call_tool("get_prices", {"device_ids": ["ezcap-401"]})
                self.assertFalse(result.is_error, result.content)
                prices = result.structured_content
                self.assertFalse(prices["price_service_available"])
                self.assertFalse(prices["live_prices_available"])
                self.assertEqual(prices["observations"][0]["origin"], "historical")
                self.assertEqual(prices["observations"][0]["offer"], device["offers"][0])


if __name__ == "__main__":
    unittest.main()
