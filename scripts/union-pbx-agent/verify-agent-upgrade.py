#!/usr/bin/env python3
"""Compatibility gate for a shared PABX agent release.

Never regenerate a dialplan from an unknown diff: releases with changed output
must ship an explicit, tested migration (managed_migrations.py) before this gate
can pass. Every profile and every managed file is inspected before reporting.
Only --migrate writes, and only files a registered migration explains byte for byte.
"""
import argparse
import importlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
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


def migrations():
    """Always the copy shipped beside this gate, never the one already installed."""
    spec = importlib.util.spec_from_file_location("managed_migrations", Path(__file__).with_name("managed_migrations.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def check_profile(agent, profile, strict=False):
    report = migrations().inspect(agent, profile)
    if report["problems"]:
        raise RuntimeError("; ".join(report["problems"]))
    if strict and report["pending"]:
        raise RuntimeError("Migration required for managed file: " + report["pending"][0]["name"])
    return report


def locked(agent, action):
    for _ in range(20):
        try:
            with agent.operation_lock():
                return action()
        except agent.OperationLockBusy:
            time.sleep(0.5)
    raise RuntimeError("Shared operation lock busy")


def failed(profile, problem):
    return {"profile": profile, "files": [], "pending": [], "diffs": [], "problems": [problem]}


def worker(args):
    if args.idle:
        agent = load_candidate(args.candidate, args.installed)
        locked(agent, agent.assert_no_calls)
        return
    managed = migrations()
    if args.reload_migrated:
        agent = load_candidate(args.candidate, args.installed)
        locked(agent, lambda: managed.reload_restored(agent, args.profile))
        return
    try:
        agent = load_candidate(args.candidate, args.installed)
        if args.migrate:
            report = managed.public(locked(agent, lambda: managed.apply(agent, args.profile, args.migrate)))
        else:
            report = managed.public(locked(agent, lambda: managed.inspect(agent, args.profile)))
    except Exception as error:
        report = failed(args.profile, "Falha ao conferir o perfil - " + managed.describe(error))
    Path(args.report).write_text(json.dumps(report))


def run(args, profile, *extra):
    subprocess.run(
        [sys.executable, "-B", __file__, str(args.candidate), str(args.installed), "--profile", profile, *extra],
        check=True, timeout=300,
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("candidate", type=Path)
    parser.add_argument("installed", type=Path)
    parser.add_argument("--profile")
    parser.add_argument("--idle", action="store_true")
    parser.add_argument("--report")
    parser.add_argument("--plan", type=Path, help="grava quantos arquivos precisam de migracao")
    parser.add_argument("--strict", action="store_true", help="depois de instalar: nada pode restar para migrar")
    parser.add_argument("--migrate", type=Path, help="aplica as migracoes com backup nesta pasta")
    parser.add_argument("--reload-migrated", type=Path, help="recarrega perfis depois de restaurar o backup")
    args = parser.parse_args()
    if args.idle or args.profile:
        worker(args)
        return
    if args.reload_migrated:
        marker = args.reload_migrated / "MIGRATED"
        for profile in (marker.read_text().split() if marker.is_file() else []):
            run(args, profile, "--reload-migrated", str(args.reload_migrated))
        return
    reports = []
    with tempfile.TemporaryDirectory() as folder:
        for index, profile in enumerate(profiles()):
            target = Path(folder) / str(index)
            extra = ["--report", str(target)]
            if args.migrate:
                extra += ["--migrate", str(args.migrate)]
            try:
                run(args, profile, *extra)
                reports.append(json.loads(target.read_text()))
            except Exception as error:
                reports.append(failed(profile, "Falha ao conferir o perfil (" + type(error).__name__ + ")"))
            if args.migrate and reports[-1]["problems"]:
                break
    print(migrations().render(reports), flush=True)
    if args.plan:
        args.plan.write_text(str(sum(len(report["pending"]) for report in reports)))
    if any(report["problems"] for report in reports):
        sys.exit(1)
    if args.strict and any(report["pending"] for report in reports):
        sys.exit(1)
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
