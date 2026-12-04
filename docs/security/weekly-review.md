# Weekly security review

Run this procedure on the privately configured security-review schedule. Keep
automation identifiers, account status, and report storage details outside this
repository.

## Additional defensive review

When an approved defensive security model is available, use it for threat
modeling, code review, vulnerability triage, and patch validation of
dotenc-owned code. Limit reproduction to generated keys and synthetic data in
disposable environments. Record the actual model and program in the private
report when exposed; otherwise mark program selection as unverified. Account
access alone does not prove which program served a request.

This adds a review lens. Keep the independent Grok CLI review before each
security-remediation commit, final-head CodeRabbit review, required CI, protected
merge, and public artifact verification. Stay within the authorized security
routine and its restrictions on live secrets, host upgrades, external targets,
and public vulnerability disclosure.

## Aikido cross-check

Use the `aikido:aikido-issues` skill each week to triage dotenc's Aikido feed,
including dependency, code, secret, infrastructure, and container findings that
apply to the audited revision or published artifacts. First verify that the
repository is enabled in Aikido, which branch and images it scans, and the time
and result of its last completed scan. Scheduled scanning is not proof that
the current review branch was covered. Record relevant issue IDs, severity,
affected locations, disposition, and scan
freshness in the dated report without copying secret values. Confirm material
findings against primary advisories and actual dotenc reachability.

Check automatic coverage before requesting a manual scan. When the current
default-branch scan is complete and covers the audited revision, do not run a
redundant full scan solely because the weekly review fired. Use the
`aikido:scan` skill's path-based scan for code generated or changed during
remediation, before committing it, even if the scheduled default-branch scan is
current; that scan has not seen the local patch. Also use a targeted scan when
automatic coverage is absent, stale, failed, or misses an in-scope branch or
file. Pass saved file paths, in batches of at most 50, without reading or
uploading file contents yourself; do not scan unrelated dirty work. Resolve
actionable results and rescan the affected paths. If the Aikido MCP connection
or its issue feed is unavailable, inspect the signed-in Aikido repository/feed
read-only when accessible, record the source and MCP limitation, and continue
the independent audits and Grok/CodeRabbit gates. Never call an unavailable
scan or feed a pass.

## Scope and evidence

1. Read repository instructions and the latest report in the private review
   archive configured for the automation. Record the
   review date/time zone, local branch/SHA, dirty paths, upstream main SHA, and
   published CLI version/gitHead. Preserve unrelated changes. Compare upstream
   through Git objects or an isolated checkout; never reset the active worktree.
2. Inventory all manifests and lockfiles. The root workspace covers `cli/`,
   `website/`, and `docs-site/` when present in the audited revision. Audit
   `scripts/readme-demos/` and [dotenc/vscode-extension](https://github.com/dotenc/vscode-extension) at their own lockfile roots. Record the extension revision and published versions separately. Include checked-in action bundles, runtime pins, container bases,
   installers, publisher tools, and newly added packages.
3. Run `bun audit --json` at each lockfile root and `bun audit --prod --json` at
   the repository root. Use `bun why <package>` separately for each finding and
   record its resolved version and dependency path. Inspect transitive overrides
   explicitly: an empty `bun outdated` result can omit an overridden runtime
   such as Electron. Audit commands send package
   names and versions to the registry; never send environment values or keys.
4. Check primary-source GitHub advisories, upstream releases and CVE records.
   Confirm affected ranges, patched versions, withdrawal status and publication
   dates. Deduplicate GHSA/CVE aliases and repeated hits across lockfiles. Keep
   upstream severity separate from demonstrated dotenc exposure. A clean npm
   audit does not cover the runtime, OS packages, bundled browser engines, or
   undisclosed vulnerabilities.
5. Give Bun specific attention: compare the installed version, `packageManager`,
   CLI test guard, workflow pins, Dockerfiles, demo tooling and the runtime
   embedded in standalone releases. Review security fixes and breaking changes
   after the pinned version. A Bun release overview may include older fixes;
   establish introduction/fix versions before attributing a CVE to the pin.
   Upgrading a developer's Bun does not repair already distributed binaries.
   When a fix is merged but unreleased, verify a checksum-matched released
   artifact with synthetic input before marking installed-user exposure fixed.
   Also check Node's bundled OpenSSL/Undici, Electron/Chromium, cryptographic
   dependencies, build tools and container distributions. Inventory published
   image packages and compare vendor security databases, including backports;
   never infer vulnerability solely from an upstream version number.
   Recheck previously patched libraries against newly published advisories;
   an earlier remediation does not cover later disclosures. Compare every
   installed OS source package, then narrow source-level hits to installed
   binaries/modules and reachable features. A lagging vendor security JSON
   feed may require the package commit/changelog plus signed repository indexes.
6. Review encryption/AAD, key parsing and minimum sizes, access revocation,
   plaintext/key lifetime, temp-file cleanup on errors, permissions, symlinks,
   bounded parsing, path validation, subprocess arguments/environment, provider
   redaction, extension Workspace Trust and machine-scoped settings, installers,
   Actions event trust, immutable dependencies and release provenance. Compare
   README and SECURITY claims with actual behavior. Identify local-only work.
7. Reproduce suspected bugs using generated keys, synthetic values and private
   temporary directories. Do not read real private keys or print real secrets.
   For cleanup bugs, use a real child process rather than mocking `process.exit`.
   Remove synthetic plaintext/key artifacts after recording redacted evidence.
8. Run relevant existing tests, lint and typecheck. For a full baseline use CLI,
   extension, website, diff-action, publisher and demo tests; verify the committed
   action bundle. Run Docker E2E when available. Record skips, unavailable tools,
   platforms not exercised and exact audit failures; never call those passes.
   If host stalls cause timeouts, retain the initial failure logs and report
   a bounded rerun at the unchanged revision separately; do not silently discard
   failures or change timeouts just to obtain a pass.
   For a local documentation-site branch, also run its own AGENTS.md checks in
   isolation and distinguish that result from main and public deployment.

## Commands

Run commands from their stated directory. Do not install or upgrade dependencies
in the active checkout just to make an audit pass.

| Directory | Commands |
| --- | --- |
| Repository root | `bun audit --json`; `bun audit --prod --json`; `bun outdated --recursive`; `bun run lint`; `bun run typecheck`; `bun run actions:test-diff`; `bun run actions:check-diff-bundle`; `bun run packages:test-publisher` |
| `cli/` | `bun run test`; `bun run test:e2e` |
| `dotenc/vscode-extension` repository | `bun audit --json`; `bun outdated`; `bun run test` |
| `website/` | `bun run test` |
| `docs-site/` (when present) | Root `bun run docs:check`; `bun run docs:test`; `bun run --cwd docs-site validate:cli`; `bun run site:build`; `bun run --cwd docs-site validate:links` |
| `scripts/readme-demos/` | `bun audit --json`; `bun outdated`; `bun run test` |

## Deliverable and boundaries

Save a dated report in the private review archive configured for the automation,
with a clear verdict, severity and remediation priority, file/line evidence,
resolved/fixed versions, primary-source links, test results, remaining coverage
gaps and changes since the previous review.
Keep safe machine-readable dependency evidence beside the report. Report both
new findings and whether earlier findings remain unresolved.
Keep this procedure in the repository, but do not recreate
`docs/security/reviews/` or place per-run reports and evidence in the working tree.

When the private task instructions authorize end-to-end security maintenance,
remediate available applicable security patches, obtain an independent
security review through the `grok` CLI, and ship and verify the fixes through the
normal protected release flow. This public procedure does not itself grant
permission to publish or deploy.

Security maintenance does not take over unrelated feature PRs. Documentation-site
feature delivery belongs to its own workflow: do not merge or manage it here.
Audit those dependencies and record relevant security findings, but do not
count their PR completion as unfinished security-release work. Security reports,
README/SECURITY corrections
required by a security fix, and this review guidance remain within scope.

1. Use an isolated checkout and preserve unrelated dirty work. Patch every
   affected lock scope and runtime/image pin; retain explicit residual findings
   where vendors have no applicable fix. Reassess new vendor disclosures even
   when a component was patched in the previous release.
2. Prepare the complete patch, including meaningful regression checks,
   documentation, affected package versions (patch for maintenance unless a
   different bump is required), and exact setup-action defaults. Run required
   tests/builds/audits. Before committing, use the `grok` CLI to independently
   review the full uncommitted patch and relevant surrounding implementation.
   Follow the pre-commit review procedure below; resolve findings locally.
3. Commit the reviewed content and consolidate the push. Open a non-draft PR,
   resolve human/bot feedback through the same local review procedure, and merge only the final
   reviewed head with required checks satisfied. Never bypass branch protection.
4. Use existing release channels. Verify the merged SHA, npm gitHead/integrity,
   release tag and checksums, embedded runtime, synthetic security behavior,
   both-architecture image packages/labels, and applicable signed repositories
   and fresh installs. A merged fix or available vendor package is not proof
   of a shipped fix. Recover failed publication through the existing workflow.
5. Record unavailable fixes, blocked review/CI/credentials or failed artifact
   verification accurately and report the concrete next action.
   Never invent a pass, silently waive an advisory, or weaken security gates.
   Review unresolved Debian OpenSSH and OpenSSL issues in this routine. Do not
   recreate the retired separate daily Bookworm checker.
   Track upstream/vendor fixes and actual affected-package availability, then
   ship applicable fixes through this routine. Investigate a workaround if a
   reachable attack surface is identified; a version warning is not a patch
   and the npm-only notice does not cover OCI images.

The maintenance scope excludes unrelated features, host upgrades, destructive
changes, external contact and public vulnerability disclosure. Keep detailed
unfixed reports and review transcripts local. Report shipped versions,
verification, meaningful findings or blockers; stay quiet only when no changes,
fixes or actionable findings remain.

## Runtime mitigation scope

Match application mitigations to demonstrated exposure and severity. Unavailable
Node/Debian OpenSSL fixes do not justify blocking normal dotenc workflows solely
for a version string. Use a narrowly scoped informational npm-runtime notice
when useful, account for vendor backports, and
check Node's linked OpenSSL rather than a potentially unrelated system executable.
A warning is not a patch and does not establish absence of exploit paths.

## External review and CI availability

### Grok before committing

Review the complete proposed change before every security-remediation commit,
including tests, documentation, version bumps, generated artifacts and new files.
Give Grok the base revision, the full proposed diff and enough surrounding code
to assess trust boundaries and interactions. Explicitly examine read/write
failures, state persistence, concurrency and cleanup when relevant. Do not limit
the review to a known finding or a tiny hunk that hides affected control flow.

Address actionable findings locally, rerun affected checks, and have Grok
re-review substantive changes before committing. Record the model, session,
verdict, base revision and a diff/file-hash manifest identifying the exact
reviewed content, including new files. Verify the committed tree matches that
content; a new commit SHA alone does not require another Grok review. Content
changes do require reassessment and substantive changes require re-review.

Push the consolidated, validated result once local review closes. Remote pushes
can trigger CodeRabbit; local commits alone do not. For later bot findings,
collect and address the actionable feedback together, complete the same Grok
gate, then push one reviewed batch. This reduces avoidable review rounds without
waiving CodeRabbit's independent review or guaranteeing it finds no new issues.

Review-service quotas can apply across PRs. Request the release PR review first
and confirm acceptance before requesting secondary reviews. Respect an explicit
reset deadline instead of treating a green rate-limit status as a completed
review. When CI has no execution steps and
reports failure to acquire a hosted runner, inspect GitHub's incident status;
retain the failed attempt and retry without changing source or weakening gates.

When batching verification, record and assert each check’s exit code. A later passing shell command must never mask an earlier failing lint/typecheck/test command. Read the failed diagnostic before calling the batch green.

## Published GitHub Actions

Verify the public wrapper repository and its advertised major tag, plus the
implementation ref it delegates to. Compare actual defaults and generated
bundle hashes with the reviewed source; updating a monorepo template does not
publish that wrapper. Keep explicit caller version overrides working.

Read each repository's rulesets as well as legacy branch protection; a 404 from
the legacy endpoint alone does not establish absence of protection. Require
exact-head independent review before a normal protected merge. Follow the
documented moving-major-tag release flow and verify the public ref and bytes.
Before advancing a shared implementation ref, inspect its complete Actions
diff for unrelated, unshipped features; keep those in their own workflow.

A Grok CLI empty or unmapped tools allowlist can leave the full toolset available. Check warnings and the actual transcript before claiming tools were disabled. A turn-budget exhaustion is not a verdict; retain it and require an explicit final review result.
