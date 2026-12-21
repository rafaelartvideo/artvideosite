import ast
from pathlib import Path
import re
import unittest

# Isolate the pure parser; tests don't require Asterisk or local credentials.
source = Path(__file__).with_name("agent.py").read_text()
tree = ast.parse(source)
function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "parse_extension_presence")
scope = {"re": re, "AgentError": ValueError}
exec(compile(ast.Module(body=[function], type_ignores=[]), "presence_parser", "exec"), scope)
parse = scope["parse_extension_presence"]
A = "uw-" + "a"*32
B = "uw-" + "b"*32
C = "uw-" + "c"*32

class ExtensionPresenceTests(unittest.TestCase):
    def test_observed_status_and_tenant_scope(self):
        raw = f""" Contact:  <Aor/ContactUri........................> <Hash....> <Status> <RTT(ms)..>
 Contact:  {A}/sip:alice@example.invalid  abcd Avail 12.345
 Contact:  {B}/sip:bob@example.invalid  efgh Unavail nan
 Contact:  {C}/sip:other@example.invalid  abcd Avail 1.2
Objects found: 3
"""
        self.assertEqual(parse(raw, {A, B, "union-301"}), [
            {"endpoint_name":"union-301","state":"offline"},
            {"endpoint_name":A,"state":"online"},
            {"endpoint_name":B,"state":"offline"},
        ])

    def test_empty_confirmed_snapshot(self):
        self.assertEqual(parse("No objects found.\n", {A}), [{"endpoint_name": A, "state": "offline"}])

    def test_incomplete_or_failed_cli_does_not_report_disconnected(self):
        for raw in ("", "No such command", "Objects found: 1", "Contact: malformed\nObjects found: 1"):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                parse(raw, {A})

    def test_unqualified_contact_is_not_confirmed_online(self):
        raw=f"Contact: {A}/sip:a@host abcd NonQual nan\nObjects found: 1\n"
        self.assertEqual(parse(raw,{A}), [{"endpoint_name":A,"state":"unknown"}])

    def test_any_reachable_contact_keeps_extension_online(self):
        raw=f"Contact: {A}/sip:a@host abcd Avail 1.0\nContact: {A}/sip:b@host efgh Unavail nan\nObjects found: 2\n"
        self.assertEqual(parse(raw,{A}), [{"endpoint_name":A,"state":"online"}])

if __name__ == "__main__":
    unittest.main()
