#!/usr/bin/env bash
# Build a reviewed docs revision with the released CLI, then assemble it with today's homepage.
set -euo pipefail
version=${1:?expected CLI version}
cli_sha=${2:?expected CLI commit}
docs_sha=${3:?expected docs commit}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $cli_sha =~ ^[0-9a-f]{40}$ && $docs_sha =~ ^[0-9a-f]{40}$ ]]
scratch=$(mktemp -d)
cleanup() {
  git worktree remove --force "$scratch/source" || true
  rm -rf "$scratch"
}
trap cleanup EXIT

if ! git cat-file -e "$docs_sha^{commit}" 2>/dev/null; then
  git fetch --no-tags origin "$docs_sha"
fi
git worktree add --detach "$scratch/source" "$docs_sha"
(
  cd "$scratch/source"
  git restore --source="$cli_sha" --staged --worktree -- cli
  bun install --frozen-lockfile
  # Use the exact published entry point with the frozen workspace dependencies.
  registry=https://registry.npmjs.org
  tarball="$scratch/cli.tgz"
  integrity=$(npm view --registry="$registry" "@dotenc/cli@$version" dist.integrity)
  curl -fsSL --retry 3 "$registry/@dotenc/cli/-/cli-$version.tgz" -o "$tarball"
  [[ "sha512-$(openssl dgst -sha512 -binary < "$tarball" | openssl base64 -A)" == "$integrity" ]]
  mkdir -p cli/dist
  tar -xOf "$tarball" package/dist/cli.js > cli/dist/cli.js
  export DOTENC_DOCS_CLI="$PWD/cli/dist/cli.js"
  export DOTENC_DOCS_RUNTIME=node
  export DOTENC_DOCS_PUBLISHED=1
  [[ $(node "$DOTENC_DOCS_CLI" --version) == "$version" ]]
  bun run --cwd docs-site validate:cli
  bun run docs:build
)
bun run --cwd website build
bun docs-site/scripts/assemble.ts "$scratch/source/docs-site/dist"
bun run --cwd docs-site validate:links
