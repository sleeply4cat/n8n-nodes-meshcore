#!/usr/bin/env python3
"""Build upstream role applications for Linux without editing the checkout."""

import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

lab = Path(__file__).resolve().parent
os.chdir(lab)
repo = Path(os.getenv("MC", "../../../upstream/MeshCore")).resolve()
crypto = Path(os.getenv("CRYPTO", ".crypto")).resolve()
if not (crypto / "AES128.cpp").is_file():
    sys.exit("Set CRYPTO to rweather/Crypto 0.4.0")
versions = sys.argv[1:] or ["1.19.0"]


def run(args):
    subprocess.run(args, check=True)


def sources(version):
    refs = []
    for role in ("companion", "repeater"):
        refs.append(
            subprocess.check_output(
                [
                    "git",
                    "-C",
                    repo,
                    "rev-parse",
                    "--verify",
                    f"{role}-v{version}^{{commit}}",
                ],
                text=True,
            ).strip()
        )
    if refs[0] != refs[1]:
        sys.exit("Role tags point to different commits")
    root = lab / "build" / refs[0]
    if not (root / "complete").exists() or (
        version == "1.19.0" and not (root / "examples/simple_sensor").exists()
    ):
        root.mkdir(parents=True, exist_ok=True)
        with subprocess.Popen(
            [
                "git",
                "-C",
                repo,
                "archive",
                refs[0],
                "src",
                "lib/ed25519",
                "examples/companion_radio",
                "examples/simple_repeater",
                *(["examples/simple_sensor"] if version == "1.19.0" else []),
            ],
            stdout=subprocess.PIPE,
        ) as p:
            subprocess.run(["tar", "-x", "-C", root], stdin=p.stdout, check=True)
            if p.wait():
                sys.exit("archive failed")
        (root / "complete").touch()
    return root


def compile_one(pair):
    _, cmd = pair
    return subprocess.call(cmd) == 0


def build(version):
    if version not in ("1.16.0", "1.17.1", "1.18.0", "1.19.0"):
        sys.exit("unsupported version")
    root = sources(version)
    dest = lab / "build" / version
    dest.mkdir(exist_ok=True)
    common = [
        "-O1",
        "-ffunction-sections",
        "-fdata-sections",
        "-I" + str(root / "lib/ed25519"),
    ]
    flags = common + [
        "-std=c++17",
        "-DHOST_BUILD",
        "-DENABLE_PRIVATE_KEY_EXPORT=1",
        "-DRP2040_PLATFORM",
        "-DMAX_GROUP_CHANNELS=8",
        "-DMAX_CONTACTS=100",
        '-DDEFAULT_FLOOD_SCOPE_NAME="lab"',
        '-DADMIN_PASSWORD="lab-only"',
        "-Ilinux",
        "-I" + str(root / "src"),
        "-I" + str(crypto),
        "-include",
        "linux/Arduino.h",
    ]
    files = [
        (src, common)
        for src in (root / "lib/ed25519").glob("*.c")
        if src.name != "seed.c"
    ]
    files += [
        (crypto / (name + ".cpp"), flags)
        for name in [
            "Crypto",
            "Hash",
            "SHA256",
            "SHA512",
            "AES128",
            "AESCommon",
            "BlockCipher",
            "Ed25519",
            "Curve25519",
            "BigNumberUtil",
        ]
    ]
    files += [
        (root / "src" / (name + ".cpp"), flags)
        for name in ["Mesh", "Packet", "Dispatcher", "Utils", "Identity"]
    ]
    for name in [
        "BaseChatMesh",
        "StaticPoolPacketManager",
        "AdvertDataHelpers",
        "TxtDataHelpers",
        "ClientACL",
        "CommonCLI",
        "CommonGpsPrefs",
        "CommonRadioPrefs",
        "ConfigSerializer",
        "DynamicConfigSerializer",
        "IdentityStore",
        "RegionMap",
        "TransportKeyStore",
    ]:
        src = root / "src/helpers" / (name + ".cpp")
        if src.exists():
            files.append((src, flags))
    todo = {}
    outputs = {}
    for role, example in [
        ("companion", "companion_radio"),
        ("repeater", "simple_repeater"),
        *([("sensor", "simple_sensor")] if version == "1.19.0" else []),
    ]:
        folder = root / "examples" / example
        opts = flags + ["-I" + str(folder), "-DLAB_" + role.upper()]
        role_files = [
            folder / ("SensorMesh.cpp" if role == "sensor" else "MyMesh.cpp"),
            lab / "linux/main.cpp",
        ]
        if role == "companion":
            role_files.append(folder / "DataStore.cpp")
        objects = []
        for src, args in files + [(s, opts) for s in role_files]:
            obj = dest / ((role + "-" if src in role_files else "") + src.name + ".o")
            objects.append(obj)
            todo[obj] = (
                src,
                ["gcc" if src.suffix == ".c" else "g++", *args, "-c", src, "-o", obj],
            )
        outputs[dest / role] = objects
    stamp = max(
        p.stat().st_mtime
        for p in [
            Path(__file__),
            *Path("linux").glob("*.h*"),
            root / "complete",
            *crypto.glob("*.h"),
        ]
    )
    jobs = [
        (src, cmd)
        for obj, (src, cmd) in todo.items()
        if not obj.exists() or obj.stat().st_mtime < max(stamp, src.stat().st_mtime)
    ]
    with ThreadPoolExecutor(max_workers=6) as pool:
        if not all(pool.map(compile_one, jobs)):
            return False
    for out, objs in outputs.items():
        run(["g++", "-static", "-Wl,--gc-sections", *objs, "-o", out])
    print("Built", version, root.name[:8], flush=True)
    return True


sys.exit(0 if all(build(v) for v in versions) else 1)
