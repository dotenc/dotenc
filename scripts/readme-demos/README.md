# README terminal demos

These scripts generate the animated terminal examples embedded in
`cli/README.md`. Terminalizer is isolated here because version `0.12.0` uses a
native PTY and Electron renderer; it is not part of the root workspaces,
normal installs, or CI rendering.

The overrides keep Electron on the maintained 43.x patch line and enforce
a Node 24-compatible PTY (0.14.1), and patched js-yaml and Undici versions in the authoring dependency tree. Run
`bun audit --json` here separately from the root and extension audits when
updating the lockfile.

## Prerequisites

- Bun 1.5.0
- Node 24.24.0 or newer in the 24.x LTS line active on `PATH` (for Terminalizer's native PTY)
- WebP tools (`gif2webp` and `webpmux`; installed by Homebrew's `webp` formula)
- `git`, `ssh-keygen`, `nano`, and `expect`
- A real terminal/TTY when recording

Install the pinned authoring dependency with Node 24.24.0 or newer in the 24.x LTS line active:

```bash
bun install --cwd scripts/readme-demos --frozen-lockfile
```

The package postinstall uses Bun to download the pinned Electron binary while
the active Node 24 runtime selects the matching native PTY ABI.

## Regenerate

From the repository root:

```bash
bun run readme:demos:record
bun run readme:demos:check
```

`record` creates the scripted scene, sanitizes its YAML, renders a high-density
lossless animated WebP, and removes the temporary home, repository, keys, and
renderer data. To render
the committed sanitized recordings without recording again:

```bash
bun run readme:demos:render
```

Visible commands are emitted one character at a time with a fixed varied
cadence. The quickstart opens the real `dotenc env edit` flow in nano; an
authoring-only Expect helper types and saves the fake greeting through the
editor. It invokes the real `dev` command action directly, avoiding the CLI's
unrelated network update check during authoring.

The git-diff scene silently commits a fake encrypted baseline, rotates and
re-encrypts it, then runs the real Git textconv flow. Only the visible `git`
commands are recorded, and randomized blob hashes are normalized before the
recording is committed.

The committed outputs are:

- `scripts/readme-demos/recordings/*.yml` — sanitized, reviewable Terminalizer
  recordings
- `assets/demos/*.webp` — rendered README assets

## Safety rules

- Never run `terminalizer share`; it uploads the complete recording YAML.
- Keep `--skip-sharing` on every recording command.
- Only use the generated temporary SSH keys and obviously fake values.
- Review recording diffs and inspect every WebP frame before committing.
- Keep each asset under 3 MiB and within 2200×1200 pixels.
- Rendering is manual. CI installs the frozen tool dependencies with lifecycle scripts
  disabled and runs the checker; it does not run Terminalizer.

### Dependency security overrides

Electron is pinned to 43.10.1, which includes the December 2026 Node 24.24.0
security fixes. This is a local demo renderer, not a shipped CLI runtime. The `argparse`
2.0.1 override removes the unpatched `sprintf-js` dependency from js-yaml 3's
CLI without replacing Terminalizer's YAML API. `bun run test` exercises the
legacy argument aliases, conversions and error paths; validate rendering when
changing either override. These tools are for sanitized local demo assets and
are not shipped in the CLI package.

The `semver` 7.8.6 override fixes range-parsing CPU exhaustion in demo tooling.
Demo range inputs are local; this package is not part of the shipped CLI.

The `follow-redirects` 1.16.2 override strips declared sensitive headers on
redirects to unrelated hosts or less secure protocols, including array-form
headers, names containing regular-expression metacharacters, and cross-realm
arrays. It retains those headers on redirects to related subdomains, which
callers must trust. This override also applies to the separate extension
publishing toolchain; it is not part of the installed extension or CLI runtime.
