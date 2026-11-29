#!/usr/bin/env bash
# Local loop: regenerate the example and build it (feed as for verify-net.sh).
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
npx tsx "$here/packages/cli/src/main.ts" generate "$here/examples/${1:-rentals}" --force
"$here/eng/verify-net.sh" "$here/examples/${1:-rentals}" "${2:-}"
