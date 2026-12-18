#!/usr/bin/env bash
# Tests for the migrate-project skill's upgrade script
# (src/skills/migrate-project/scripts/upgrade.py),
# run against the astra-tools the plugin pins, as the packaged script is.
# Needs uv and git.
set -euo pipefail
cd "$(dirname "$0")/.."
pin=$(node -e '
  const c = require("./skills.config.json");
  const p = c.plugins.find((p) => p.tools && p.tools["astra-tools"]);
  process.stdout.write(p.tools["astra-tools"]);
')
# No bytecode beside the script: the build would otherwise see it.
export PYTHONDONTWRITEBYTECODE=1
exec uv run --isolated --python 3.12 --with "astra-tools==$pin" --with "pyyaml>=6" --with pytest \
  pytest -q tests/upgrade "$@"
