#!/usr/bin/env bash
set -euo pipefail

policy="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/dependabot-policy.jq"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
count=0

check() {
  local name=$1 expected=$2 deps=$3 files=$4 actual
  printf '%s\n' "$files" > "$tmp/files.json"
  actual=$(jq -c --slurpfile files "$tmp/files.json" -f "$policy" <<< "$deps")
  if [[ "$actual" != "$expected" ]]; then
    printf 'FAIL: %s (expected %s, got %s)\n' "$name" "$expected" "$actual" >&2
    exit 1
  fi
  count=$((count + 1))
  printf 'PASS: %s\n' "$name"
}

npm='[{"dependencyName":"pg","dependencyType":"direct:production","packageEcosystem":"npm_and_yarn","directory":"/app","maintainerChanges":false,"updateType":"version-update:semver-patch","prevVersion":"8.4.1","newVersion":"8.4.2"}]'
npm_files='[{"filename":"app/package-lock.json","status":"modified"}]'
minor=$(jq -c '.[0] |= (.newVersion="8.5.0" | .updateType="version-update:semver-minor")' <<< "$npm")
check 'npm patch' true "$npm" "$npm_files"
check 'npm direct development' true "$(jq -c '.[0] |= (.dependencyName="@types/pg" | .dependencyType="direct:development")' <<< "$npm")" "$npm_files"
check 'npm minor' true "$minor" "$npm_files"
check 'npm major' false "$(jq -c '.[0] |= (.newVersion="9.0.0" | .updateType="version-update:semver-major")' <<< "$npm")" "$npm_files"
check 'npm 0.x' false "$(jq -c '.[0] |= (.prevVersion="0.4.1" | .newVersion="0.4.2")' <<< "$npm")" "$npm_files"
check 'npm unknown' false "$(jq -c '.[0].updateType=null' <<< "$npm")" "$npm_files"
check 'npm prerelease' false "$(jq -c '.[0].newVersion="8.4.2-beta"' <<< "$npm")" "$npm_files"
check 'npm downgrade' false "$(jq -c '.[0].newVersion="8.4.0"' <<< "$npm")" "$npm_files"
check 'npm indirect' false "$(jq -c '.[0].dependencyType="indirect"' <<< "$npm")" "$npm_files"
check 'npm maintainer change' false "$(jq -c '.[0].maintainerChanges=true' <<< "$npm")" "$npm_files"
check 'npm extra file' false "$npm" "$(jq -c '. + [{filename:"src/index.ts",status:"modified"}]' <<< "$npm_files")"
check 'npm mixed compatible updates' true "$(jq -cn --argjson a "$npm" --argjson b "$minor" '$a+$b')" "$npm_files"
check 'npm package manifest' true "$npm" '[{"filename":"app/package.json","status":"modified"},{"filename":"app/package-lock.json","status":"modified"}]'
check 'npm outside app' false "$(jq -c '.[0].directory="/"' <<< "$npm")" "$npm_files"
check 'npm unexpected root file' false "$npm" '[{"filename":"package-lock.json","status":"modified"}]'
check 'npm browser compatibility' false "$(jq -c '.[0].dependencyName="puppeteer-core"' <<< "$npm")" "$npm_files"
check 'npm grouped with browser dependency' false "$(jq -c '. + [.[0] | .dependencyName="puppeteer-core"]' <<< "$npm")" "$npm_files"
check 'empty metadata' false '[]' "$npm_files"
check 'empty files' false "$npm" '[]'

docker='[{"dependencyName":"postgres","dependencyType":"direct:production","packageEcosystem":"docker","directory":"/docker/xiv-craftsmanship-db","maintainerChanges":false,"updateType":"version-update:semver-minor","prevVersion":"16.3-alpine3.18","newVersion":"16.4-alpine3.18"}]'
check 'Postgres image requires review' false "$docker" '[{"filename":"docker/xiv-craftsmanship-db/Dockerfile","status":"modified","additions":1,"deletions":1,"patch":"-FROM postgres:16.3-alpine3.18\n+FROM postgres:16.4-alpine3.18"}]'
check 'scraping image requires review' false "$(jq -c '.[0] |= (.dependencyName="ghcr.io/puppeteer/puppeteer" | .directory="/docker/xiv-craftsmanship-scraping" | .prevVersion="26.1.0" | .newVersion="26.3.0")' <<< "$docker")" '[{"filename":"docker/xiv-craftsmanship-scraping/Dockerfile","status":"modified","additions":1,"deletions":1,"patch":"-FROM ghcr.io/puppeteer/puppeteer:26.1.0\n+FROM ghcr.io/puppeteer/puppeteer:26.3.0"}]'

actions='[{"dependencyName":"github/codeql-action/init","dependencyType":"direct:production","packageEcosystem":"github_actions","directory":"/","maintainerChanges":false,"updateType":"version-update:semver-patch","prevVersion":"4.39.5","newVersion":"4.39.6"}]'
printf -v old_sha '%040d' 1
printf -v new_sha '%040d' 2
action_files() {
  local name=${1:-github/codeql-action/init} path=${2:-.github/workflows/codeql.yml}
  local target=${3:-$name} ref=${4:-$new_sha} patch
  printf -v patch '@@ -1 +1 @@\n-        uses: %s@%s # v4.39.5\n+        uses: %s@%s # v4.39.6' "$name" "$old_sha" "$target" "$ref"
  jq -cn --arg path "$path" --arg patch "$patch" '[{filename:$path,status:"modified",additions:1,deletions:1,patch:$patch}]'
}
check 'Actions patch' true "$actions" "$(action_files)"
check 'Actions minor with v prefix' true "$(jq -c '.[0] |= (.prevVersion="v4.39.5" | .newVersion="v4.40.0" | .updateType="version-update:semver-minor")' <<< "$actions")" "$(action_files)"
check 'Actions major' false "$(jq -c '.[0] |= (.newVersion="5.0.0" | .updateType="version-update:semver-major")' <<< "$actions")" "$(action_files)"
check 'Actions non-SHA reference' false "$actions" "$(action_files github/codeql-action/init .github/workflows/codeql.yml github/codeql-action/init v4.39.6)"
check 'Actions changed source' false "$actions" "$(action_files github/codeql-action/init .github/workflows/codeql.yml other/action)"
check 'Actions policy workflow' false "$actions" "$(action_files github/codeql-action/init .github/workflows/dependabot-policy.yml)"
check 'Actions policy dependency' false "$(jq -c '.[0].dependencyName="dependabot/fetch-metadata"' <<< "$actions")" "$(action_files dependabot/fetch-metadata)"
check 'Actions additional metadata without diff' false "$(jq -c '. + [.[0] | .dependencyName="other/action"]' <<< "$actions")" "$(action_files)"
check 'Actions composite' true "$actions" "$(action_files github/codeql-action/init .github/actions/setup-project/action.yml)"
check 'Actions missing patch' false "$actions" "$(action_files | jq -c '.[0].patch=null')"
check 'mixed ecosystems' false "$(jq -cn --argjson a "$npm" --argjson b "$actions" '$a+$b')" "$npm_files"

printf '%s policy cases passed\n' "$count"
