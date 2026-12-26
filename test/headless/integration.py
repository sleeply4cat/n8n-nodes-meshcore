"""Run the project's disposable n8n launcher with a separate smoke scenario."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

lab = Path(__file__).resolve().parent
pkg = lab.parents[1]
with tempfile.TemporaryDirectory() as tmp:
    stage = Path(tmp)
    (stage / "scripts").mkdir()
    (stage / "test/integration").mkdir(parents=True)
    for name in ["package.json", ".nvmrc", "scripts/dev-n8n.sh"]:
        shutil.copy2(pkg / name, stage / name)
    shutil.copytree(pkg / "dist", stage / "dist")
    (stage / "test/integration/companion.cjs").touch()
    (stage / "test/integration/smoke-n8n.mjs").symlink_to(lab / "workflow.mjs")
    env = dict(
        os.environ,
        SKIP_BUILD="1",
        MESHCORE_TEST_MUX="0",
    )
    for version in sys.argv[1:] or ["2.50.20", "3.7.6"]:
        if version not in ["2.50.20", "3.7.6"]:
            raise ValueError(version)
        subprocess.run(
            [
                "bash",
                "scripts/dev-n8n.sh",
                os.getenv("N8N_TEST_PORT", "16580"),
                "--smoke",
            ],
            cwd=stage,
            env=dict(env, N8N_VERSION=version),
            check=True,
        )
