---
title: "Share access with a team"
description: "Share access with a team with dotenc, the Git-native encrypted environment CLI."
---

## Team Collaboration

In a real-world scenario, you will likely have multiple environments (e.g., `development`, `test`, `production`) and a team of developers who need access to these environments. Let's walk through how to set this up.

### Granting access to a new team member

Alice opens a pull request containing only her public key. If her CLI lists
OpenSSH under `dotenc key add --help` for `--from-file`, she can import her
existing `.pub` directly. On CLI 0.15.8, use
`dotenc key add alice --from-ssh ~/.ssh/id_ed25519` for the key-add step
below. Both commands write the same public file in her clone.

```bash
git switch -c add-alice-key
dotenc key add alice --from-file ~/.ssh/id_ed25519.pub
git add .dotenc/alice.pub
git commit -m "Add Alice's public key"
git push -u origin add-alice-key
```

Before merging, a teammate compares the output of
`openssl dgst -sha256 .dotenc/alice.pub` in the PR with Alice’s result for the
same file over a trusted channel. Merging the key registers Alice’s identity.
She still needs a grant for each environment.

After the key PR merges, a teammate who can decrypt both `development` and
`test` starts from the updated default branch and opens a grant PR:

```bash
git switch -c grant-alice-access
dotenc auth grant development alice
dotenc auth grant test alice
git add .env.development.enc .env.test.enc
git commit -m "Grant Alice access to development and test"
git push -u origin grant-alice-access
```

Once the grant PR merges, Alice pulls the changes and can use those two
environments with her matching SSH private key. Production permissions stay
as they were.

### Revoking access from a team member

To revoke a team member's key from every environment in the current repository
state (e.g., John), use `auth purge`:

```bash
dotenc auth purge john --yes
```

This resolves John's alias to its key fingerprint, preflights every environment,
revokes and re-encrypts every affected environment, verifies the fingerprint is
gone everywhere, and only then removes every `.pub` alias for that same key.
Review the paths reported by `git status --short` and stage only the encrypted
files and deleted aliases affected by the purge. For example:

```bash
git checkout -b offboard-john
git status --short
git add -u -- .dotenc/john.pub .env.development.enc .env.test.enc
git commit -m "Offboard John from all environments"
git push origin offboard-john
```

Once merged, John's private key can no longer decrypt the current environment
files. `auth purge` does not rewrite Git history or erase existing clones, so
that key may still decrypt historical ciphertext addressed to it. Complete
offboarding also requires removing repository access and rotating every
external secret. If policy requires removing historical ciphertext, rewrite or
purge the retained history and require fresh clones, while assuming old clones,
mirrors, backups, and other copies remain readable.

If you only want to remove the key file without revoking environment access, use `key remove`:

```bash
dotenc key remove john
```

This removes the `.pub` file only. Recipients in existing ciphertext keep access. To offboard someone, run `auth purge` while their alias is still present.

### Listing access

```bash
dotenc auth list [environment]
```

Lists all public keys that have access to the specified environment.
