---
title: "Vercel"
description: "Vercel for dotenc."
---

Vercel project environment variables are available during the build and to
deployed Functions at runtime. Marking a key **Sensitive** hides its value in
the dashboard. A Function can still read it and decrypt any environment
granted to that key. [Vercel environment variables](https://vercel.com/docs/environment-variables)

- For a static-only site, use [Vercel’s Git integration](#cloud-build-with-vercel).
  Check whether your framework generates Functions or middleware, even if you
  have no API routes.
- For a project with Functions, or whenever the key must stay on the build
  runner, [build in external CI](#build-in-external-ci). Vercel receives the
  prebuilt output. Store only the credentials your Functions need at runtime
  in the Vercel project.

Do not put secrets that must stay hidden from users in client-exposed variables
such as `NEXT_PUBLIC_*`. Frameworks may inline those values into browser
bundles.

## Cloud build with Vercel

| Path | Build runner | CD runner | GitHub secrets | dotenc identity | dotenc GitHub Actions |
| --- | --- | --- | --- | --- | --- |
| Cloud build | Vercel build workers | Vercel deployments | None | Vercel gets `DOTENC_PRIVATE_KEY_BASE64`, plus optional passphrase | No |

Use this path only for static output. Store this identity only in Vercel.
GitHub sends repository events and needs no dotenc key for this build.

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

For a static-only deployment, in the Vercel project settings, set `DOTENC_PRIVATE_KEY_BASE64` for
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

Wrap the command that Vercel already runs. For example, a static Vite site
with production builds can use this script:

```json
{
  "scripts": {
    "build": "vite build",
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

## Build in external CI

Use a dedicated CI identity for each trusted deployment environment. Grant
the production identity access only to an encrypted environment containing
the values this build needs. Store its private key and optional passphrase
only in the protected CI build job. Leave all dotenc bootstrap variables out
of Vercel project and team settings, including shared variables. Disable the
parallel Git deployment for this project so CI owns the release.

**Build job.** On a fresh runner, check out the reviewed revision and install
locked dependencies. Configure your framework to produce Vercel Build Output
API files in `.vercel/output`, including Function bundles. For example, an
Astro project using its Vercel adapter can run `astro build` through its normal
`npm run build` script. [Astro’s Vercel adapter](https://docs.astro.build/en/guides/integrations-guide/vercel/#usage) · [Build Output API](https://vercel.com/docs/build-output-api)

Map the CI secret to `DOTENC_PRIVATE_KEY_BASE64` for the build and scan steps
only. Map `DOTENC_PRIVATE_KEY_PASSPHRASE` there too if the key requires it.
The first scan checks active bootstrap values. The second checks the named
application values inside the encrypted environment. This production example
uses an encrypted environment named `production-build` and a private
build-time value named `CMS_TOKEN`. Replace the name with each private value
your build consumes, repeating `--secret-name` as needed.

```sh
set -eu
: "${DOTENC_PRIVATE_KEY_BASE64:?Set the CI build key for this step}"
./node_modules/.bin/dotenc run --strict -e production-build npm run build
test -f .vercel/output/config.json
./node_modules/.bin/dotenc doctor artifacts .vercel/output --strict
./node_modules/.bin/dotenc run --strict -e production-build \
  ./node_modules/.bin/dotenc doctor artifacts .vercel/output --secret-name CMS_TOKEN --strict
```

Transfer only the scanned `.vercel/output/` directory from that run after both
scans succeed. Keep the CI workspace, caches, dotenv files, and credentials
out of the artifact. [Artifact scan coverage](/docs/reference/artifacts/)

**Deploy job.** On a fresh runner, install a pinned Vercel CLI from a trusted
lockfile outside the artifact. Restore the approved output into
`.vercel/output/` in an otherwise empty working directory. Set
`VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` from trusted CI configuration. Supply
`VERCEL_TOKEN` only to the upload step. Set `VERCEL_CLI` to the absolute path of the pinned executable:

```sh
"${VERCEL_CLI:?Set the trusted Vercel CLI path}" deploy --prebuilt --prod
```

For a preview, grant a separate CI key to `preview-build`. Change both
`-e production-build` arguments to `-e preview-build` and scan the private
values used by that build. Upload that preview artifact without `--prod`.
If a project previously stored a dotenc key in Vercel, remove the variable,
revoke the old key, and redeploy with a new CI-only identity. Previous
deployments retain their environment. Rotate credentials the old key could
decrypt if it may have been exposed. [Prebuilt deployments and limitations](https://vercel.com/docs/cli/deploy#prebuilt)

## Security notes

- Give each build runner a dedicated key with access only to its target
  environment. Keep preview and production grants separate.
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
