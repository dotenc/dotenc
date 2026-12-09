# AGENTS.md

## Why (Project Purpose)

`dotenc` is a security-focused monorepo for encrypted `.env` workflows powered by SSH keys.

Product priorities are explicit and ordered:

1. **Security:** preserve the cryptographic and access-control guarantees; never use real secrets or private keys in repository or test artifacts.
2. **Developer experience:** make secure workflows clear, ergonomic, and unsurprising across the CLI, VS Code extension, and docs.

Never weaken security for convenience. Within those guarantees, treat avoidable friction, surprising behavior, and unnecessary steps as product bugs. Preserve CLI correctness and packaging behavior across both priorities.

## What (Repo Map)

- `cli/` — Bun + TypeScript CLI published as `@dotenc/cli` (`dotenc` command)
- `website/` — marketing/docs website build; see `website/AGENTS.md` for design and validation guidance
- `scripts/` — coverage merge/summary scripts used by root test coverage workflows
- `docs/` — implementation references and deep dives (read only when relevant)
- `docs-site/` — Astro Starlight public documentation; see `docs-site/AGENTS.md` for content sources and validation

Notes:

- Root workspaces are declared in `package.json`.
- The [VS Code extension](https://github.com/dotenc/vscode-extension) has its own source, tests, and release workflow. Check CLI changes that affect its commands or JSON responses against the standalone extension.
- Package versions are independent.
  Scope security releases to the affected package/toolchain; verify whether a
  patched development dependency is included in the shipped artifact.

## How (Working Rules)

- Use `bun` for installs, scripts, tests, and builds.
- CI installs must explicitly use `--frozen-lockfile`. Audit the root and README demo lockfiles, including development dependencies. Audit the standalone VS Code extension separately.
- Prefer scoped checks in the package you changed before running broader repo checks.
- Follow existing code patterns and let deterministic tools (Biome/tests/typecheck) catch style issues.
- When disagreeing with a CodeRabbit finding, reply in its thread and tag `@coderabbitai`. Leave the thread open until the bot replies and any objections are addressed.
- Do not commit real secrets, private keys, or local `.env` files. Use fixtures and temp directories.
- Keep plaintext temporary files inside cleanup-protected scopes; test exit/failure
  cleanup with real subprocesses, since mocking `process.exit` changes control flow.
- Keep changes minimal and package-scoped unless the task explicitly spans multiple packages.
- Keep automatic CLI update checks in interactive `dev` only. Cache attempts,
  including failures, for 24 hours. The extension has its own update check.
  Read the current home configuration before merging cache changes so a
  registry request does not overwrite editor preferences saved during the wait.
- When the CLI learns to read an environment format, update
  `dotenc.environmentFormats` in `cli/package.json`. Interactive `dev` uses
  this published list to identify a compatible update for a newer file.
- For every PR, check `README.md` and `SECURITY.md` against the actual product
  behavior. Keep the README simplicity- and DX-first, with a quick start and
  simple examples at the top and links to the full documentation. Keep SECURITY
  precise about guarantees, trade-offs, and the overall security model.
- Clear owned data-key buffers in `finally` after encryption as well as decryption; validate success and failure paths without logging key bytes.
- Keep `SECURITY.md` in sync with the implementation. Update it whenever you change cryptographic algorithms, key handling, file permissions, input validation, command execution, or the installation flow.
- V3 binds the per-file UUIDv4 as AAD. Preserve it across saves and moves.
  Legacy files upgrade on edit, rename, or explicit `doctor migrate`.
  Keep plain doctor scans read-only. `dev` and `run` warn once on stderr when
  loading legacy files. Doctor reports duplicate IDs and `env reidentify` repairs the selected copy.

CLI packaging gotcha (important):

- `cli/src/cli.ts` already has the shebang. `bun build` preserves it in `dist/cli.js`.
- Do not prepend another shebang in build scripts (Node will fail if the file ends up with two shebang lines).

Bun temp files:

- Bun may create `cli/*.bun-build` temp files during builds. They are ignored and should not be committed.

## Setup / Installs

- Node development/CI baseline: `.node-version` (24.24.0). README demo authoring must use the patched Node 24 line and its compatible native PTY; do not restore the obsolete Node 16 requirement.
- Bun version: `1.4.5` (verify with `bun --version`; use a scoped runtime when host upgrades are outside the task)
- Commit the root text `bun.lock`; use `bun install --frozen-lockfile` for reproducible verification. Rebuild `actions/diff/dist/index.js` when changing the pinned Bun compiler.
- Root deps: `bun install`
- CLI deps: included via root workspace install (or `cd cli && bun install`)
- Website deps: included via root workspace install (or `cd website && bun install`)
- Audit the `scripts/readme-demos/` lockfile separately from the workspace lockfile.

## Validation (Run What Matches Your Change)

Root (cross-cutting changes):

- `bun run lint`
- `bun run typecheck`

CLI (`cli/`):

- `bun run test` (enables Bun's per-file isolation — always use the package script so `--isolate` is not omitted)
- `bun run typecheck`
- `bun run build`
- If touching CLI packaging/bin behavior:
  - `node dist/cli.js --help`
  - `node dist/cli.js --version`
- If touching standalone binary release flow (platform-specific):
  - `bun run build:binary:darwin-arm64` (on macOS arm64)
  - `./dist/dotenc-darwin-arm64 --help`
- E2E (Docker required, slower):
  - `bun run test:e2e`

Website (`website/`):

- `bun run build`
- `bun run dev` (manual verification)

Coverage (when requested):

- Root summary: `bun run test:coverage`
- Full (includes CLI e2e coverage): `bun run test:coverage:full`

## Pre-Commit Gate

For security remediation, have the `grok` CLI review the complete uncommitted
patch, including version and documentation changes, before committing. Resolve
findings and rerun relevant checks locally, then consolidate the push to avoid
unnecessary CodeRabbit rounds. Follow the privately maintained security-review
procedure for evidence and failure-path requirements.
Record the reviewed diff and file hashes.

Before committing any CLI changes, all of the following must pass:

- `bun run lint`  (root or `cd cli`)
- `bun run typecheck`  (from `cli/`)
- `bun run test`  (from `cli/`)
- `bun run test:e2e`  (Docker — run when touching run/dev or any child-process path)

Coverage:
- CLI line coverage must stay ≥ 90%: `bun run test:coverage` in `cli/`.
- Every new command file must be fully exercised by unit tests.

## Progressive Disclosure (Read Only If Relevant)

- `README.md` — product purpose, security model, install methods, user workflows
- `cli/README.md` — CLI-focused usage and distribution context
- `SECURITY.md` — full cryptographic design, threat model, key material handling, and vulnerability reporting
- [Environment format v3](docs/plans/environment-format-v3.md) covers ID-based AAD, filesystem renames, and legacy compatibility.
- `docs/VSCODE.md` — extension behavior, prerequisites, and settings
- `docs/plans/zed-extension.md` — Zed integration requirements and staged plan; native encrypted editing depends on public document/save APIs and a shared CLI revision/atomic-write contract. Task support alone is not native editing support.
- The official operational skill is maintained separately in `dotenc/skills`; for dotenc development work, inspect and modify this repository directly instead of following consumer workflows from that skill.
- `scripts/coverage-summary.sh` and `scripts/merge-lcov.ts` — coverage aggregation details
- [CLI directory scope](docs/NESTING.md) covers project discovery and local
  environments. Use `resolveProjectRoot` for project public keys and target
  the invocation directory for single-environment grants and revocations.
- `docs/plans/artifact-doctor.md` — artifact scanner contract, encoding/compression limits, redaction, and pre-release acceptance checks; keep incomplete scans distinct from successful scans.
- Store per-run security reports, evidence, and operational review guidance
  outside this repository. Keep docs-site PR delivery separate.
- `docs/plans/dotenc-doctor.md` — doctor diagnostics and opt-in format migration, finding and exit semantics, JSON redaction, and repair boundary.
- `docs/plans/documentation-site.md` — docs framework decision, GitHub Pages integration, README migration, and skill-link compatibility.

## Release / Versioning Notes

- Reserve `linux-packages` deployment records for Linux repository publication
  and metadata refreshes. AUR publishing and validation-only runs use the
  protected environment with deployment tracking disabled.
- npm CLI releases use `cli/package.json` version (`@dotenc/cli`), not the root `package.json` version.
- When changing `cli/package.json` version, update the exact default in both
  `actions/setup/action.yml` and
  `actions/wrapper-repos/setup-action/action.yml`; the setup action must not
  default to npm's mutable `latest` tag.
- Put release-specific upgrade instructions in `docs/releases/<CLI version>.md`.
  The release workflow includes that file above the generated GitHub changelog.
- The default OCI runtime is Debian 13 Trixie; retain Bookworm package-install compatibility tests separately. OCI builds must refresh distribution packages and pass `scripts/check-image-security.sh`; see `docs-site/src/content/docs/ci/containers.md` for package floors and vendor-backport limitations.
- Validate both JS entrypoint (`dist/cli.js`) and compiled binary when changing CLI build/packaging behavior.
- Verify releases against the merged commit: npm `gitHead`, the GitHub release tag, and checksum-matched published binaries. A successful merge alone does not confirm publication.
