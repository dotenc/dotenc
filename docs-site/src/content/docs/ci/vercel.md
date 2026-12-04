---
title: "Vercel"
description: "Vercel for dotenc."
---

This runbook describes the provider-owned cloud build path for Vercel. Choose
this path when Vercel's Git integration owns the build and deploy lifecycle:
Vercel checks out the repository, installs dependencies, runs the build command,
and deploys the resulting output.

Give Vercel its own dotenc identity. For this path, GitHub Actions does not
receive a dotenc provider key.

## When to use this

Use this runbook when a Vercel project keeps build-time configuration in
encrypted `.env.*.enc` files and needs those values during the Vercel build, for
example:

- framework configuration read during `next build`, `vite build`, or another
  build command
- intentionally public client variables such as `NEXT_PUBLIC_*`
- API origins, feature flags, analytics IDs, or integration IDs that are safe to
  bundle
- serverless function build configuration that is resolved before deployment

Do not put secrets that must stay hidden from users in client-exposed variables
such as `NEXT_PUBLIC_*`. Frameworks may inline those values into browser
bundles.

Runtime secrets for Vercel Functions should use Vercel environment variables
directly. The cloud build path below is for decrypting values during the build
command, not for running dotenc inside deployed serverless functions.

## Cloud build with Vercel

| Path | Build runner | CD runner | GitHub secrets | dotenc identity | dotenc GitHub Actions |
| --- | --- | --- | --- | --- | --- |
| Cloud build | Vercel build workers | Vercel deployments | None | Vercel gets `DOTENC_PRIVATE_KEY_BASE64`, plus optional passphrase | No |

In this mode, GitHub only sends repository events through the Vercel Git
integration. Vercel is the system that decrypts dotenc values, so Vercel gets
the provider identity.

### 1. Grant the production identity access

In a project with an encrypted `production` environment, generate a dedicated
key and commit its public key and grant:

```bash
# Keep this shell open until the key is stored and the temporary files are removed.
key_dir="$(mktemp -d)"
ssh-keygen -t ed25519 -f "$key_dir/vercel-production" -N "" -C "vercel-production"
dotenc key add vercel-production --from-ssh "$key_dir/vercel-production"
dotenc auth grant production vercel-production
git add .dotenc/vercel-production.pub .env.production.enc
git commit -m "Grant Vercel production builds access"
```

### 2. Store a different key for each build context

In the Vercel project settings, set `DOTENC_PRIVATE_KEY_BASE64` for
**Production** only. Mark the project variable as sensitive. Encode the production key for that field:

```bash
base64 < "$key_dir/vercel-production" | tr -d '\n'
```

After saving it, remove the local key files:

```bash
rm "${key_dir:?}/vercel-production" "$key_dir/vercel-production.pub"
rmdir "$key_dir"
```

For trusted preview builds that need the encrypted `preview` environment,
repeat the key generation, grant, storage, and cleanup steps with
`vercel-preview` as the key filename and alias, and `preview` as the **only**
environment granted to it. Stage `.dotenc/vercel-preview.pub` and
`.env.preview.enc`. Set the preview key as the value of the same variable for
**Preview** only. If you use passphrases, scope
`DOTENC_PRIVATE_KEY_PASSPHRASE` to the corresponding key’s context.

Build scripts and dependencies can read any key provided to their build.
Withhold bootstrap credentials from builds that execute untrusted changes.

### 3. Install dotenc in the project build

Add dotenc as a development dependency so Vercel's normal install step makes the
CLI available to the build command:

```bash
npm install --save-dev @dotenc/cli
```

Use the package manager that matches the project if it is not npm.

### 4. Wrap the Vercel build command

Wrap the command that Vercel already runs. For a simple production-only project,
use a dedicated build script:

```json
{
  "scripts": {
    "build": "next build",
    "build:vercel": "dotenc run --strict -e production npm run build"
  }
}
```

Set Vercel's Build Command to:

```bash
npm run build:vercel
```

For projects that use both production and preview encrypted environments, map
the Vercel environment to a dotenc environment in a small script:

```sh
#!/usr/bin/env sh
set -eu

selected="${DOTENC_ENVIRONMENT:-${VERCEL_TARGET_ENV:-${VERCEL_ENV:-}}}"
: "${selected:?Set DOTENC_ENVIRONMENT for this deployment or expose Vercel system variables}"

exec ./node_modules/.bin/dotenc run --strict -e "$selected" npm run build
```

Set Vercel's Build Command to run that script, for example:

```bash
sh scripts/vercel-build.sh
```

For a custom deployment environment, scope a dedicated key and set
`DOTENC_ENVIRONMENT` to its matching encrypted environment.

## Security notes

- Use a separate dotenc key for Vercel instead of reusing a developer,
  GitHub Actions, Netlify, or EAS key.
- Grant the Vercel key only to environments that Vercel builds.
- Do not store the Vercel provider key in GitHub for this path.
- Do not print decrypted values, run `env`, or enable shell tracing with
  `set -x`.
- Do not write decrypted `.env` files into the repository or Vercel build
  output.
- Keep runtime secrets in Vercel environment variables unless and until dotenc
  ships a dedicated runtime secret sync helper.
- Rotate the Vercel dotenc key and affected environment values if a Vercel
  build worker, deploy log, or project secret is suspected to be compromised.

## Troubleshooting

- `No private keys found`: `DOTENC_PRIVATE_KEY_BASE64` is missing, malformed, or
  scoped to the wrong Vercel environment.
- `Environment not found`: the build selected a dotenc environment that is not
  committed or does not match the environment name passed to `-e`.
- `Permission denied`: the Vercel public key was added, but it has not been
  granted to the encrypted environment used by the build command.
- Values missing in browser code: confirm the framework's public-variable
  prefix and remember that only intentionally public values should use it.

## References

- [Vercel builds](https://vercel.com/docs/builds)
- [Vercel build configuration](https://vercel.com/docs/builds/configure-a-build)
- [Vercel environment variables](https://vercel.com/docs/environment-variables)
- [Vercel sensitive environment variables](https://vercel.com/docs/environment-variables/sensitive-environment-variables)
