---
title: "Development and personal profiles"
description: "Development and personal profiles with dotenc, the Git-native encrypted environment CLI."
---

## Run commands on an environment

For development, the `dev` command always loads the required shared
`development` environment and, when available, one accessible
`personal.<profile>` overlay:

```bash
dotenc dev <command> [...args]
```

Example:

```bash
dotenc dev node app.js
```

Personal profiles are discovered only along the effective ancestor chain (or
only in the current directory with `--local-only`). Access is tested by the
recipient fingerprint against your available private keys; `.dotenc/*.pub`
filenames are human-readable aliases and do not choose a namespaced
`personal.<profile>` profile.

- One accessible profile is selected automatically.
- Several accessible profiles prompt in an interactive terminal. In
  non-interactive use, pass `--profile <name>`.
- `--profile alice` means the `personal.alice` environment.
- No personal environment is a healthy state: `dev` runs with `development`
  only.
- A requested missing/inaccessible profile, or discovered profiles with no
  accessible candidate, warns and continues with `development` only. Add
  `--strict` to make that personal-profile failure fatal.
- `development` is always required, even without `--strict`.

```bash
dotenc dev --profile alice bun run start
dotenc dev --profile alice --strict bun run start
```

The `personal.*` namespace is a breaking replacement for legacy personal
environments named directly after a key alias. When no namespaced personal
profile is selected, `dotenc dev` may print a read-only warning about an
accessible environment that matches the former convention. The warning is only
a migration hint: `dev` never auto-loads or modifies the candidate, because an
unprefixed environment may be legitimate. This legacy hint requires the exact
`.dotenc/<name>.pub` alias to exist and validate, its fingerprint to be a
recipient in every effective `.env.<name>.enc` layer, and every layer to decrypt
and authenticate successfully. Starting in CLI 0.15.8, the legacy check reads
up to 64 candidate aliases. Each must be a regular, non-symlink file of at
most 64 KiB. Skipped aliases do not affect the required development environment.
An unprefixed environment can still be selected explicitly:

```bash
dotenc run -e alice bun run test
```

For existing personal environments, follow the [migration guide](/docs/guides/rename/).

## When a file needs a newer CLI

If a development or personal environment declares a format newer than your CLI
can read, `dotenc dev` reports the file’s format and the highest one your CLI
supports. On interactive installs that check npm for updates, it uses the
latest release’s declared formats to tell you whether upgrading will help.
It reuses the 24-hour update cache, including when the update notice was
already shown. Piped commands report the local mismatch offline.

Starting with CLI 0.16.0, each npm release lists the environment formats it can
read. To check a specific release, run:

```sh
npm view @dotenc/cli@0.16.0 dotenc.environmentFormats --json
```

For 0.16.0 the list is `[1, 2, 3]`. A release without this field has not
declared its compatibility. Older installed CLIs keep their original diagnostics.
