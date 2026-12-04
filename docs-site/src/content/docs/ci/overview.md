---
title: "Use dotenc in CI/CD"
description: "Use dotenc in CI/CD with dotenc, the Git-native encrypted environment CLI."
---

## CI/CD Integration

CI runners and build servers need their own identity to decrypt environments. The approach is the same as local development: generate a key, grant access, and provide the private key at runtime.

### 1. Generate a dedicated CI key

Create an Ed25519 key pair for your CI environment. This example creates a
passwordless key; if you choose a passphrase-protected key, also set
`DOTENC_PRIVATE_KEY_PASSPHRASE` in your CI provider:

```bash
ci_key_dir="$(mktemp -d)"
ssh-keygen -t ed25519 -f "$ci_key_dir/ci_key" -N "" -C "ci"
```

This produces two files: `$ci_key_dir/ci_key` (private) and `$ci_key_dir/ci_key.pub` (public).

Keep the private key outside the repository. The temporary directory above
is private and outside the project. Never commit the private key.

### 2. Add the key and grant access

Register the public key in the project and grant it access to the environments CI needs:

```bash
dotenc key add ci --from-ssh "$ci_key_dir/ci_key"
dotenc auth grant test ci
dotenc auth grant production ci
git add .dotenc/ci.pub .env.test.enc .env.production.enc
git commit -m "Add CI key and grant access to test and production"
git push
```

### 3. Set the private key in your CI provider

Base64-encode the private key file and store the result as a secret environment
variable named `DOTENC_PRIVATE_KEY_BASE64` in your CI provider:

```bash
base64 < "$ci_key_dir/ci_key" | tr -d '\n'
```

`DOTENC_PRIVATE_KEY` with the raw private key text is still supported for
backwards compatibility, but new provider setup should use
`DOTENC_PRIVATE_KEY_BASE64`.

If this private key is passphrase-protected, also set:

```bash
DOTENC_PRIVATE_KEY_PASSPHRASE=<your-passphrase>
```

Once stored, delete the local private key file:

```bash
rm "$ci_key_dir/ci_key" "$ci_key_dir/ci_key.pub"
rmdir "$ci_key_dir"
```

The project keeps its public-key copy in `.dotenc/ci.pub`.

### 4. Use dotenc in your CI pipeline

With `DOTENC_PRIVATE_KEY_BASE64` set (and `DOTENC_PRIVATE_KEY_PASSPHRASE` when
using an encrypted key), dotenc will automatically pick up the key. No `~/.ssh`
directory required:

```bash
dotenc run --strict -e test npm test
dotenc run --strict -e production node app.js
```

### GitHub Actions example

See [Run one command](/docs/ci/github-actions/#run-one-command) for a complete
workflow that runs the test suite with the encrypted `test` environment.

### Reusable GitHub Actions

The [action guide](/docs/ci/github-actions/#actions) covers setup, running a
command, exporting selected variables, and writing a credential to a file.
For [redacted pull-request diffs](/docs/ci/github-actions/#redacted-pull-request-diffs),
use a separate, narrowly granted diff identity.
