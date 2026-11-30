#!/usr/bin/env bash
# Run in the isolated exact-source builder, never as a local heavy fallback.
set -euo pipefail
cd "$(dirname "$0")/../.."
base=506147e70bdd476da245fbcff77f47a430bda74c
if ! git cat-file -e "$base^{commit}" 2>/dev/null; then
  git fetch --no-tags --depth=1 origin "$base"
fi
changed_files=$(git diff --name-only "$base" HEAD -- 'packages/ledger/*.ts' 'packages/ledger/**/*.ts' 'packages/affiliate/*.ts' 'packages/affiliate/**/*.ts')
run_tmp=$(mktemp -d /tmp/platform-accounts-check.XXXXXX)
trap 'rm -rf -- "$run_tmp"' EXIT
export TMPDIR="$run_tmp" XDG_CACHE_HOME="$run_tmp/cache"
mkdir -p "$XDG_CACHE_HOME"
node --version; pnpm --version; git rev-parse HEAD
pnpm exec turbo run build --filter=@platform-modules/affiliate... --concurrency=2
pnpm --filter @platform-modules/ledger exec vitest run src/debit-currency.test.ts src/accounts.test.ts
pnpm --filter @platform-modules/affiliate exec vitest run src/account-sweep-isolation.test.ts src/payout-account.test.ts src/payout-funding-migration.test.ts src/payouts.test.ts
pnpm --filter @platform-modules/ledger typecheck
pnpm --filter @platform-modules/affiliate typecheck
node tools/ledger-accounts-smoke.mjs
node packages/affiliate/tools/payout-accounts-smoke.mjs
pnpm --filter @platform-modules/ledger test
pnpm --filter @platform-modules/affiliate test
node tools/validate-registry.mjs
node tools/packaging-conformance.mjs
pnpm exec ast-grep --version
while IFS= read -r file; do
  [[ -f "$file" ]] || continue
  pnpm exec slopgate --file "$PWD/$file" --config "$PWD/.slopgate/config.toml"
done <<< "$changed_files"
printf '%s\n' 'Ledger accounts verification: PASS'
