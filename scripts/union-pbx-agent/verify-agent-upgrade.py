#!/usr/bin/env python3
"""Read-only compatibility gate for a shared PABX agent release.

Never regenerate a dialplan from an unknown diff: releases with changed output
must ship an explicit, tested migration before this gate can pass.
"""
import argparse
import importlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import time
import uuid

ROOT = Path("/etc/union-pbx-agent")


def profiles(root=ROOT):
    if root.is_symlink():
        raise RuntimeError("Unsafe configuration directory")
    result = []
    legacy = root / "agent.json"
    if legacy.is_symlink():
        raise RuntimeError("Unsafe legacy configuration")
    if legacy.is_file():
        result.append("legacy")
    tenants = root / "tenants"
    if tenants.is_symlink():
        raise RuntimeError("Unsafe tenant directory")
    for config in sorted(tenants.glob("*/agent.json")):
        org = config.parent.name
        if config.is_symlink() or config.parent.is_symlink() or not config.is_file():
            raise RuntimeError("Unsafe tenant configuration")
        if str(uuid.UUID(org)) != org or json.loads(config.read_text()).get("organization_id") != org:
            raise RuntimeError("Invalid tenant identity")
        result.append(org)
    return result


def load_candidate(candidate, installed):
    # Resolve auxiliary modules exactly as the installer will leave them: the whole
    # candidate release first, and whatever only exists on the VPS after it.
    candidate, installed = Path(candidate).resolve(), Path(installed).resolve()
    staged = candidate.parent != installed
    sys.path.insert(0, str(installed))
    if staged:
        sys.path.insert(0, str(candidate.parent))
    spec = importlib.util.spec_from_file_location("agent", candidate)
    module = importlib.util.module_from_spec(spec)
    sys.modules["agent"] = module
    spec.loader.exec_module(module)
    if staged:
        # Helper-bundle checks describe the INSTALLED files; the new set is verified again after install.
        for name in ("recording_runtime", "universal_runtime_adapter"):
            if (installed / (name + ".py")).is_file() and importlib.util.find_spec(name) is not None:
                importlib.import_module(name).__file__ = str(installed / (name + ".py"))
    return module


def check_profile(agent, profile):
    if profile != "legacy":
        agent.select_profile(profile)
    agent.validate_profile_config(json.loads(agent.AGENT_CONFIG.read_text()))
    queues, routes, _, _ = agent.render_queue_configs()
    internal, _ = agent.render_internal_routes()
    for path, expected in (
        (agent.MASTER_FILE, agent.render_master()),
        (agent.DIALPLAN_MANAGED, internal),
        (agent.QUEUE_FILE, queues),
        (agent.QUEUE_TEST_FILE, routes),
    ):
        if path.is_symlink():
            raise RuntimeError("Unsafe managed file: " + path.name)
        # Legacy installation has optional, manually opted-in features.
        if profile == "legacy" and not path.exists():
            continue
        if not path.is_file() or path.read_bytes() != expected:
            raise RuntimeError("Migration required for managed file: " + path.name)
    if profile != "legacy":
        agent._verify_profile_runtime_locked()


def worker(candidate, installed, profile, idle):
    agent = load_candidate(candidate, installed)
    for _ in range(20):
        try:
            with agent.operation_lock():
                if idle:
                    agent.assert_no_calls()
                else:
                    check_profile(agent, profile)
            return
        except agent.OperationLockBusy:
            time.sleep(0.5)
    raise RuntimeError("Shared operation lock busy")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("candidate", type=Path)
    parser.add_argument("installed", type=Path)
    parser.add_argument("--profile")
    parser.add_argument("--idle", action="store_true")
    args = parser.parse_args()
    if args.idle or args.profile:
        worker(args.candidate, args.installed, args.profile, args.idle)
        return
    for profile in profiles():
        print("Checking PABX profile: " + profile, flush=True)
        subprocess.run(
            [sys.executable, "-B", __file__, str(args.candidate),
             str(args.installed), "--profile", profile],
            check=True, timeout=120,
        )
    print("All installed PABX profiles compatible", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Never include config contents or arbitrary exception messages in logs.
        print("PABX compatibility check failed: " + type(error).__name__, file=sys.stderr)
        if type(error) is RuntimeError and str(error).startswith("Migration required for managed file: "):
            print(str(error), file=sys.stderr)
        sys.exit(1)
