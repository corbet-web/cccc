#!/usr/bin/env bash
# The scheduler supplies the verified tool, exact source identity and selected checks.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
: "${CCID_BIN:?Missing verified ccid job runtime}"
: "${CI_COMMIT_SHA:?Missing verified source commit}"
: "${CHECKS:?Missing declared check selection}"
test -x "$CCID_BIN"
export CCID_SOURCE_REVISION="$CI_COMMIT_SHA"
export npm_config_cache="${npm_config_cache:-${CI_CACHE_ROOT:?Missing persistent CI cache root}/npm}"
node --input-type=module -e 'if (Number(process.versions.node.split(".")[0]) < 26) throw new Error("cptr verification requires Node.js 26 or later")'
node --version
npm --version
"$CCID_BIN" render --repo "$PWD" --check
exec "$CCID_BIN" check --repo "$PWD" --check "$CHECKS"
