---
title: "Rename environments and migrate profiles"
description: "Rename environments and migrate profiles with dotenc, the Git-native encrypted environment CLI."
---

## Renaming an environment

**Environment format v3 requires dotenc CLI 0.16.0 or later.** Upgrade your local tools before renaming a legacy file, since the rename writes v3. Before anyone commits a v3 file, upgrade every teammate’s CLI (including the one their editor uses), CI runners, and deployments. Older CLIs cannot open the renamed file. If your repository uses the GitHub diff action, update its pin to a revision that reads v3 before committing the rename. The action bundles its own reader. [Diff action setup](/docs/ci/github-actions/#redacted-pull-request-diffs)

Move a v3 environment with your usual filesystem or Git tools. Its UUID is
stored in the encrypted file’s header. The move preserves its bytes and requires
no private key. Update commands and deployment configuration that select the old name.

```bash
git mv .env.staging.enc .env.preview.enc
dotenc run -e preview node app.js
```

For a v2 file, use `dotenc env rename` while the file still has its original
name. The command authenticates the old file and assigns a UUID once.
Future renames work with either `mv` or `dotenc env rename`. If you already
moved a v2 file, restore the old name before running the command.

```bash
dotenc env rename alice personal.alice
dotenc dev --profile alice bun run test
```

For a profile layered from the project root through the current directory,
migrate every source layer in that effective chain with one reviewed operation:

```bash
dotenc env rename alice personal.alice --all-layers
```

Use `--all-layers` from a nested directory even when the only source is a
single ancestor layer; the default command looks only in the current directory.

The command shows the source and destination paths and asks for confirmation.
A non-interactive caller must pass `--yes`; that flag skips only the prompt, not
validation, exclusive destination creation, or verification. Without
`--all-layers`, `env rename` follows other single-environment commands and acts
only in the current directory. `--all-layers` does not scan unrelated sibling
packages.

For a v1 or v2 source, dotenc verifies the original plaintext and writes a v3
destination with a new ID and IV and the exact original recipient entries.
For a v3 source, it copies and verifies the exact encrypted bytes without a
private key. Each destination is created inside a private same-parent quarantine
and published without overwrite. Its recovery link remains until source cleanup
is complete. Before deleting
any source inode, dotenc moves every source into a private same-parent
quarantine, verifies its identity, content, and permissions, and re-verifies all
destinations. Before removing each destination recovery link, dotenc proves the
live path still names the verified inode or restores that inode exclusively. A
live source path recreated concurrently is never overwritten or deleted by
cleanup.

For `--all-layers`, all destinations are verified before source cleanup starts,
but multiple filesystem operations cannot be atomic across directories. A
write or verification failure keeps every source and attempts to remove any
destinations created by that invocation. If source cleanup fails partway, all
verified destinations remain, already removed sources stay removed, and the
remaining sources stay at their old or reported quarantine paths; the command
exits non-zero and lists the state. If an unexpected object blocks exclusive
restoration, or quarantine restoration cannot be proven, the affected
quarantine path is reported and every verified destination is retained as a
recovery copy. If a source vanishes
before quarantine, its unresolved path is reported and the verified destination
is kept. If an exclusive destination restore is blocked, its private recovery
path is kept and reported. Review `git diff`,
then either remove the remaining legacy sources to finish, or restore tracked
sources from Git and remove the new destinations to roll back. A failed
best-effort destination cleanup can leave both names and must be resolved before
retrying because the destination is never overwritten. Git cannot restore an
untracked source; after partial cleanup, its verified destination is the
remaining encrypted copy.
