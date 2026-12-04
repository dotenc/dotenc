---
title: "Diagnose local setup"
description: "Diagnose local setup with dotenc, the Git-native encrypted environment CLI."
---

## Diagnose local setup

When a clone looks right but the local workflow does not, run:

```bash
dotenc doctor
```

The default scan follows the same effective scope as `dotenc dev`: project
root through the current directory. Use `--local-only` for only the current
directory, or `--all` for a bounded recursive audit from the project root.
`--profile alice` diagnoses the `personal.alice` suffix explicitly; it is not a
public-key alias lookup and cannot be combined with `--all`.

No personal profiles is healthy. Several accessible personal profiles is also
healthy; doctor reports that `dotenc dev` will prompt in an interactive
terminal. Warnings remain exit `0` by default so normal developer flow stays
usable; add `--strict` when warnings should fail automation.

The default diagnostic scan is read-only and offline. It does not repair files, fetch Git history,
invoke 1Password, open an authorization prompt, or decrypt environment
content. It checks bounded envelope metadata and matching wrapped data keys in
memory, zeroes unwrapped keys, and inspects plaintext `.env` filenames and Git
state without reading plaintext file contents.

Human output stays compact and copyable:

```text
✓ development          2 layers, data key decryptable.
! personal.alice       A tracked personal profile was deleted from the working tree.
  Paths: .env.personal.alice.enc
  Run: git -C . --literal-pathspecs restore -- .env.personal.alice.enc

0 errors · 1 warning · 4 checks passed
```

On Windows, recovery lines are labeled `Run (PowerShell)` and use PowerShell
literal quoting. JSON recovery commands remain shell-neutral argv arrays on
every platform.

Exit codes are stable:

- `0` — the scan completed without errors; warnings are allowed unless
  `--strict` is set.
- `1` — errors were found, or `--strict` promoted one or more warnings.
- `2` — the invocation was invalid or the scan/evidence could not complete.

Use `dotenc doctor --json` for one versioned JSON object. `schemaVersion: 1`
accompanies `command`, `complete`, `scope`, optional project metadata, typed
`findings`, passed checks, `summary`, and `exitCode`. Finding paths are
project-relative and recovery commands are argv arrays, not shell strings. The
report never includes plaintext variable names or values, plaintext file
contents, ciphertext, wrapped data keys, private-key material or paths, cached
provider IDs, or raw provider exceptions.

For a recovery finding, a missing or empty `commands` array means doctor could
not establish a safe command from current local evidence; it is not permission
to guess. A fresh `dotenc env create personal.<profile>` suggestion appears
only when complete, non-shallow local history finds no recoverable revision,
and the message states that the new environment starts empty and cannot
recover old values. Doctor never fetches history to change that conclusion.

## Upgrade legacy files to v3

Check the CLI your editor uses before running the migration so you can reopen the file locally. **Before committing a migrated file, make sure every teammate, CI runner, and deployment uses dotenc CLI 0.16.0 or later.** Earlier versions cannot read v3. If your repository uses the GitHub diff action, update its pin before committing the migration. The action bundles its own reader and needs a revision that supports v3. [Diff action setup](/docs/ci/github-actions/#redacted-pull-request-diffs)

On CLI 0.16.0 or later, plain `dotenc doctor` lists the eligible legacy files. To give each one a
stable ID and keep its current filename, run:

```bash
dotenc doctor migrate
```

The default scope includes the current directory and its ancestors up to the
project root. Use `--local-only` for the current directory, `--all` for the
whole project, or `--profile alice` for the `personal.alice` layers in scope.
Each file needs an authorized key.
Migration may request access through 1Password. It preserves contents and all
recipient entries. If a file fails, doctor names it and returns a nonzero
status. Rerun the same command to retry. Files already on v3 keep their IDs.
Use `dotenc doctor migrate --json` for a versioned report with `command` set to
`doctor migrate`.

`dotenc dev` and `dotenc run` print one warning to stderr when they load
legacy files. Your command still runs, including under `--strict`.

## Copied environments with the same ID

Copying a v3 file also copies its environment ID. Doctor reports
`repository.duplicate-environment-id` with the paths that share an ID.
Use `dotenc doctor --all` to include copies in sibling directories.

Choose which file should keep the original ID. In the directory of each copy
that should be independent, assign it a new ID and rerun doctor. For example,
if `.env.preview.enc` was copied from `.env.staging.enc` in the same directory:

```bash
dotenc env reidentify -- preview
dotenc doctor --all
```

The repair needs an authorized key. It preserves the copy’s contents and
recipients and leaves the original file alone.
