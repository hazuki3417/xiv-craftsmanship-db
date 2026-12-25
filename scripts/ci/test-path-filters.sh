#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/.github/config" "$tmp/scripts/ci" "$tmp/app/src"
cp "$root/.github/config/path-filters.json" "$tmp/.github/config/"
cp "$root/scripts/ci/"{detect-changes,check-gate-results}.sh "$tmp/scripts/ci/"
printf 'export {}\n' > "$tmp/app/src/existing.ts"
cd "$tmp"
git init -q
git config user.name 'CI regression test'
git config user.email 'ci@example.invalid'
git add .
git commit -qm base
base=$(git rev-parse HEAD)

reset_case() {
  git reset --hard -q "$base"
  git clean -fdq
}
assert_plan() {
  local label=$1 assertion=$2 plan
  plan=$(bash scripts/ci/detect-changes.sh "$base" HEAD)
  if ! jq -e "$assertion" <<< "$plan" >/dev/null; then
    printf 'Unexpected plan for %s: %s\n' "$label" "$plan" >&2
    exit 1
  fi
  printf 'PASS: %s\n' "$label"
}
check() {
  local file=$1 assertion=$2
  reset_case
  mkdir -p "$(dirname "$file")"
  printf 'test\n' >> "$file"
  git add -- "$file"
  git commit -qm case
  assert_plan "$file" "$assertion"
}
both_app_checks='.["db-validation"] and .["scraping-validation"] and (.["release-workflow-validation"]|not)'
all_checks='(del(.unknown) | all(. == true))'
no_checks='(del(.unknown) | all(. == false))'
check app/src/example.ts "$both_app_checks"
check 'app/src/file with spaces.ts' "$both_app_checks"
check app/package.json "$both_app_checks"
check app/package-lock.json "$both_app_checks"
check app/tsconfig.json "$both_app_checks"
check data/initialize/schema.sql '.["db-validation"] and (.["scraping-validation"]|not) and (.["release-workflow-validation"]|not)'
check data/initialize/seeder/items.sql '.["db-validation"] and (.["scraping-validation"]|not)'
check tests/classification.sql '.["db-validation"] and (.["scraping-validation"]|not)'
check docker/xiv-craftsmanship-db/Dockerfile '.["db-validation"] and (.["scraping-validation"]|not)'
check docker/xiv-craftsmanship-scraping/Dockerfile '.["scraping-validation"] and (.["db-validation"]|not)'
check .dockerignore "$all_checks"
check .github/workflows/codeql.yml "$all_checks"
check .github/workflows/quality-gate.yml "$all_checks"
check .github/dependabot.yml "$all_checks"
check scripts/ci/dependabot-policy.jq "$all_checks"
check compose.tasks.yaml "$all_checks"
check compose.yaml '.["db-validation"] and (.["scraping-validation"]|not) and (.["release-workflow-validation"]|not)'
check compose.override.yaml '.["db-validation"] and (.["scraping-validation"]|not) and (.["release-workflow-validation"]|not)'
check README.md "$no_checks"
check docs/release.md "$no_checks"
check mystery.txt '(.unknown == ["mystery.txt"]) and (del(.unknown) | all(. == true))'
reset_case
git rm -q app/src/existing.ts
git commit -qm deletion
assert_plan deletion "$both_app_checks"
reset_case
git mv app/src/existing.ts 'app/src/renamed file.ts'
git commit -qm rename
assert_plan rename "$both_app_checks"
reset_case
assert_plan empty-diff "$all_checks"
if bash scripts/ci/detect-changes.sh invalid-ref HEAD; then exit 1; fi
printf '{invalid' > .github/config/path-filters.json
if bash scripts/ci/detect-changes.sh; then exit 1; fi
reset_case
jq 'del(.["db-validation"])' .github/config/path-filters.json > missing.json
mv missing.json .github/config/path-filters.json
if bash scripts/ci/detect-changes.sh; then exit 1; fi
reset_case
jq '.["db-validation"].include=["["]' .github/config/path-filters.json > invalid.json
mv invalid.json .github/config/path-filters.json
if bash scripts/ci/detect-changes.sh; then exit 1; fi
reset_case
bash scripts/ci/detect-changes.sh > plan.json
jq -e "$all_checks" plan.json >/dev/null
jq '{detect:{result:"success"}} + (del(.unknown)|map_values({result:"success"}))' plan.json > needs.json
bash scripts/ci/check-gate-results.sh plan.json needs.json
for result in skipped failure cancelled; do
  jq --arg result "$result" '.["db-validation"].result=$result' needs.json > bad.json
  if bash scripts/ci/check-gate-results.sh plan.json bad.json; then exit 1; fi
done
jq '.detect.result="failure"' needs.json > bad.json
if bash scripts/ci/check-gate-results.sh plan.json bad.json; then exit 1; fi
jq 'del(.["db-validation"])' needs.json > bad.json
if bash scripts/ci/check-gate-results.sh plan.json bad.json; then exit 1; fi
jq 'del(.["db-validation"])' plan.json > bad-plan.json
if bash scripts/ci/check-gate-results.sh bad-plan.json needs.json; then exit 1; fi
jq '.["db-validation"]=false' plan.json > skip.json
if bash scripts/ci/check-gate-results.sh skip.json needs.json; then exit 1; fi
jq '.["db-validation"].result="skipped"' needs.json > skipped.json
bash scripts/ci/check-gate-results.sh skip.json skipped.json
echo 'CI filter and aggregate regression tests passed.'
