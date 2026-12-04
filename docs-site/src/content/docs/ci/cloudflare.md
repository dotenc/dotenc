---
title: "Cloudflare"
description: "Cloudflare for dotenc."
---

Cloudflare has several deployment paths with different trust boundaries. Choose
the path by the machine that runs the secret-dependent build:

| Path | Build owner | dotenc identity lives in | Runtime secrets live in |
| --- | --- | --- | --- |
| Pages Git integration, static output only | Cloudflare Pages | Pages production or preview secret | Not applicable |
| Pages Direct Upload | External CI or a developer machine | That external runner | Cloudflare Pages secrets for Functions |
| Workers Builds | Cloudflare Workers Builds | Build Variables and Secrets | Worker secrets |
| External `wrangler deploy` | External CI or a developer machine | That external runner | Worker secrets |

Keep identities separate across Pages, Workers, production, and preview when
those paths execute code with different review guarantees. Never give a preview
build key access to the production build environment.

A build secret is still readable by the build runner before `dotenc run`
starts. Only attach a dotenc identity to builds whose branch authors,
dependency installation, and build scripts are trusted. If preview builds can
run untrusted changes, do not give their trigger a dotenc bootstrap key.

Cloudflare Pages project variables are available at both build time and to
Pages Functions at runtime. Because that would make a dotenc bootstrap private
key available to deployed code, use the Pages Git integration recipe below only
for strictly static output. If the project has a `functions/` directory, emits
`_worker.js`, or otherwise deploys Pages Functions, use Direct Upload instead.

## Shared setup

Add dotenc as a development dependency so the selected build runner installs a
project-pinned CLI:

```bash
npm install --save-dev @dotenc/cli
npm install --save-dev --save-exact wrangler@4.123.0
```

Commit the resulting manifest and lockfile. The examples call the installed
Wrangler binary as `./node_modules/.bin/wrangler` so the deployment cannot make
`npx` download an unreviewed version. Use the equivalent local-executable form
for the package manager that owns the project. This runbook was checked against
Wrangler 4.123.0. `wrangler versions upload` requires at least 3.40.0, and
versions before 3.73.0 require Cloudflare's legacy `--x-versions` flag.

Create dedicated `production-build` and `preview-build` environments as the
explicit build allowlists:

```bash
dotenc env create production-build
dotenc env edit production-build
dotenc env create preview-build
dotenc env edit preview-build
```

Put only values required by the build in these environments. Runtime-only
credentials belong in Cloudflare runtime secrets and must not be copied into a
build environment. For static sites, the generic path in this runbook supports
only values that are safe to publish. A private build-only credential requires
an artifact scan as described under Direct Upload; without
that gate, do not provide it to a static build.

Create a dedicated key for each Cloudflare build boundary. This production
Pages example uses a passwordless automation key; if you protect the key with a
passphrase, also store `DOTENC_PRIVATE_KEY_PASSPHRASE` beside the private key:

```bash
# Keep this shell open until the provider key is stored and the temporary files are removed.
key_dir="$(mktemp -d)"
ssh-keygen -t ed25519 \
  -f "$key_dir/cloudflare_pages_production_key" \
  -N "" \
  -C "cloudflare-pages-production"
dotenc key add cloudflare-pages-production \
  --from-ssh "$key_dir/cloudflare_pages_production_key"
dotenc auth grant production-build cloudflare-pages-production
git add .dotenc .env.production-build.enc
git commit -m "Grant Cloudflare Pages access to production build environment"
```

Encode the private key before placing it in the build provider's secret store:

```bash
base64 < "$key_dir/cloudflare_pages_production_key" | tr -d '\n'
```

Store that value as `DOTENC_PRIVATE_KEY_BASE64`, then delete the local key copy:

```bash
rm "${key_dir:?}/cloudflare_pages_production_key" "$key_dir/cloudflare_pages_production_key.pub"
rmdir "$key_dir"
```

Repeat the process with different key names for every additional boundary, for
example `cloudflare-pages-preview`, `cloudflare-workers-production`, or
`cloudflare-workers-preview`. Grant each key only to its matching encrypted
environment.

## Pages Git integration

Use this path only when Cloudflare Pages owns a strictly static build. GitHub or
GitLab sends repository events, but Cloudflare checks out the code, installs
dependencies, runs the build command, and publishes the output.

### 1. Store production and preview build inputs

In **Workers & Pages > your Pages project > Settings > Variables and Secrets**,
configure these values separately for Production and Preview:

| Name | Production | Preview | Type |
| --- | --- | --- | --- |
| `DOTENC_ENVIRONMENT` | `production-build` | `preview-build` | Plain text |
| `DOTENC_PRIVATE_KEY_BASE64` | Production Pages key | Preview Pages key | Secret / encrypted |
| `DOTENC_PRIVATE_KEY_PASSPHRASE` | Only when required | Only when required | Secret / encrypted |

The preview key must not be the production key and must not be granted to the
production build environment. Remember that code pushed to a connected branch
can run during the preview build. Omit the preview bootstrap key entirely when
those branch authors are not trusted with the preview build environment.

### 2. Wrap the existing build command

Add a small checked-in script such as `scripts/cloudflare-pages-build.sh`:

```sh
#!/usr/bin/env sh
set -eu

case "${DOTENC_ENVIRONMENT:-}" in
  production-build|preview-build) ;;
  *)
    echo "DOTENC_ENVIRONMENT must be production-build or preview-build" >&2
    exit 64
    ;;
esac

exec ./node_modules/.bin/dotenc run --strict -e "$DOTENC_ENVIRONMENT" npm run build
```

Make it executable and set the Pages build command to:

```bash
chmod +x scripts/cloudflare-pages-build.sh
./scripts/cloudflare-pages-build.sh
```

Keep the existing build output directory. `dotenc run` passes decrypted values
only to the wrapped build and removes dotenc's bootstrap key variables before
starting it.

If the static site later adds Pages Functions or a framework starts emitting a
Worker, build externally, upload with Wrangler, and remove the Pages bootstrap
key. A project created for Direct Upload cannot later switch to Git integration
without creating a new project, so choose the ownership model before project
creation.

## Pages Direct Upload

Use Direct Upload when an external CI runner or a developer machine builds the
site. The runner gets the dotenc identity; Cloudflare receives only the already
built output.

In external CI, use **two jobs on separate, fresh runners**. The build job
gets the dotenc identity. The deploy job gets a narrowly scoped Cloudflare API
token. Moving credentials into a later step on the build runner still lets
build code change the Wrangler executable that will receive the token.

**Build job.** Use a trusted revision. Install locked dependencies first, then supply
the dotenc identity only to the build and scan steps:

```bash
set -eu
if [ "${CLOUDFLARE_API_TOKEN+x}" = x ] || [ "${CLOUDFLARE_ACCOUNT_ID+x}" = x ]; then
  echo "Cloudflare credentials must not be present in the build job" >&2
  exit 1
fi
./node_modules/.bin/dotenc run --strict -e production-build npm run build
```

Run the scanner in the **build step**, after generating the output and before
making it available for deployment. Scan with the bootstrap identity still in
scope. Include each private build-only value by name in a second scan inside
the same dotenc environment as the build. For example, if the build uses
`CMS_TOKEN`:

```bash
set -e
./node_modules/.bin/dotenc doctor artifacts dist --strict
./node_modules/.bin/dotenc run --strict -e production-build \
  ./node_modules/.bin/dotenc doctor artifacts dist --secret-name CMS_TOKEN --strict
```

Require both commands to succeed before transferring the publish directory as
an artifact of this build. If the site uses Pages Functions, compile them in the build job
and include the resulting advanced-mode Worker at `dist/_worker.js` in that scan. The scanner checks supported
encodings and compressed files within documented limits. See the
[artifact scanner](/docs/reference/artifacts/) for exit codes and coverage.

**Deploy job.** On a fresh runner, install Wrangler from a reviewed deployment
manifest and lockfile in a clean tools directory (for example, with `npm ci`).
Set `WRANGLER` to the absolute path of that installation’s `node_modules/.bin/wrangler`.
Supply the Cloudflare credentials only to the final upload step. Use an empty working directory and
download only the approved build’s publish output into `dist/`. Keep the
tools, configuration, and CI steps outside the artifact. Do not restore
dependencies, environment settings, executable tools, or caches from the build runner.

```bash
set -eu
if [ "${DOTENC_PRIVATE_KEY_BASE64+x}" = x ] || [ "${DOTENC_PRIVATE_KEY+x}" = x ] || [ "${DOTENC_PRIVATE_KEY_PASSPHRASE+x}" = x ]; then
  echo "dotenc bootstrap credentials must not be present in the deploy job" >&2
  exit 1
fi
unset NODE_OPTIONS NODE_PATH
"${WRANGLER:?Set the path to the trusted Wrangler executable}" pages deploy dist --project-name example-site --branch main
```

Use the project’s actual output directory, project name, and branch. Configure
runtime secrets in Cloudflare. For an interactive local deployment,
`wrangler login` and the build share a machine; only use trusted build code.

## Workers Builds

Workers Builds separates build variables and secrets from runtime variables and
secrets. Put the dotenc bootstrap identity in **Settings > Build > Build
Variables and Secrets**, never in the Worker's runtime **Variables and
Secrets**.

Configure production and non-production build triggers independently:

| Name | Production trigger | Non-production trigger | Type |
| --- | --- | --- | --- |
| `DOTENC_ENVIRONMENT` | `production-build` | `preview-build` | Plain text |
| `DOTENC_PRIVATE_KEY_BASE64` | Production Workers key | Preview Workers key | Build secret |
| `DOTENC_PRIVATE_KEY_PASSPHRASE` | Only when required | Only when required | Build secret |

Leave the non-production bootstrap fields unset when non-production branches
are not trusted with the preview build environment.

Use the same environment-selection script shape as the Pages example, but name
it for Workers and wrap the Worker's existing build command:

```sh
#!/usr/bin/env sh
set -eu

case "${DOTENC_ENVIRONMENT:-}" in
  production-build|preview-build) ;;
  *)
    echo "DOTENC_ENVIRONMENT must be production-build or preview-build" >&2
    exit 64
    ;;
esac

exec ./node_modules/.bin/dotenc run --strict -e "$DOTENC_ENVIRONMENT" npm run build
```

Set that script as the Workers Build command. Cloudflare runs a separate deploy
command after it. Remove the dotenc bootstrap inputs before Wrangler starts by
using a checked-in deployment wrapper:

```sh
#!/usr/bin/env sh
set -eu

unset DOTENC_PRIVATE_KEY_BASE64
unset DOTENC_PRIVATE_KEY
unset DOTENC_PRIVATE_KEY_PASSPHRASE
unset DOTENC_ENV

case "${1:-}" in
  production) exec ./node_modules/.bin/wrangler deploy ;;
  preview) exec ./node_modules/.bin/wrangler versions upload ;;
  *)
    echo "usage: $0 production|preview" >&2
    exit 64
    ;;
esac
```

Configure the production deploy command as:

```bash
./scripts/cloudflare-workers-deploy.sh production
```

Configure the non-production branch deploy command as:

```bash
./scripts/cloudflare-workers-deploy.sh preview
```

The wrapper limits which repository processes inherit the bootstrap key; it
does not remove the key from Cloudflare's build runner itself. Treat dependency
installation, build scripts, and repository write access as part of that trust
boundary. Keep runtime credentials out of the build allowlist. If it contains a
private build-only value, make the build command run the safe-metadata artifact
gate described above before it succeeds.

## External Wrangler deployments

When an external CI runner owns a Workers build and deployment, give that runner
a dedicated dotenc identity. Keep Cloudflare's account ID and narrowly scoped
API token in the CI provider's secret store.

Use the same two-job split as [Pages Direct Upload](#pages-direct-upload).
In the build job, run the application build with the dotenc key and no
Cloudflare credentials. Bundle the Worker into a deployment-ready module.
Run the artifact checks on the output before handing it to the deploy job.

On a fresh deploy runner, install Wrangler from the reviewed deployment
lockfile and set `WRANGLER` to its absolute path. Supply a trusted
`wrangler.jsonc` from the protected deployment revision, with the intended
Worker name, compatibility date, bindings, and `main` set to `payload/worker.js`.
Run the upload from that trusted
configuration directory. Never load configuration from the artifact. Omit custom build commands.
Download the approved build’s bundled module into `payload/worker.js`. Keep
the artifact separate from the configuration and tools; the deploy job only
uploads the module. This example assumes a single bundled JavaScript Worker:

```bash
set -eu
if [ "${DOTENC_PRIVATE_KEY_BASE64+x}" = x ] || [ "${DOTENC_PRIVATE_KEY+x}" = x ] || [ "${DOTENC_PRIVATE_KEY_PASSPHRASE+x}" = x ]; then
  echo "dotenc bootstrap credentials must not be present in the deploy job" >&2
  exit 1
fi
unset NODE_OPTIONS NODE_PATH
"${WRANGLER:?Set the path to the trusted Wrangler executable}" deploy --config wrangler.jsonc --no-bundle
```

Scope the Cloudflare token to this upload. If the framework requires another
build at deployment time, prepare a prebuilt deployment for that framework or
use [Workers Builds](#workers-builds).

## Runtime secrets

Build-time values and runtime secrets are different lifecycles:

- Pages Functions secrets belong in encrypted Pages Variables and Secrets.
- Worker secrets belong in the Worker's runtime Variables and Secrets or
  Cloudflare Secrets Store bindings.
- Plaintext `vars` in a Wrangler configuration file are not suitable for
  secrets.

There is no shipped `dotenc cloudflare secrets sync` command. Until an
allowlisted helper exists, manage runtime secrets with Cloudflare's native
controls rather than writing a decrypted `.env` or JSON file in CI.

For one-off Worker changes,
`./node_modules/.bin/wrangler secret put <KEY>` prompts for a value, but it also
creates and immediately deploys a new Worker version. For gradual deployments,
use Cloudflare's versioned secret workflow instead. Pages secrets can be entered
as encrypted values in the dashboard or with
`./node_modules/.bin/wrangler pages secret put <KEY> --project-name <PROJECT>`.

## Rollback and revocation

- **Pages:** open the project's Deployments list and roll back to a previous
  successful production deployment. Preview deployments are not rollback
  targets.
- **Workers:** use the dashboard deployment history or
  `./node_modules/.bin/wrangler rollback [VERSION_ID]`. A rollback changes the
  active Worker version but does not revert data stored in KV, D1, R2, queues,
  or other bound resources.
- **Compromised dotenc identity:** revoke its public key from every granted
  environment, commit the encrypted metadata changes, rotate affected values,
  replace the provider secret, and redeploy from reviewed code.
- **Compromised Cloudflare API token:** revoke it in Cloudflare, create a
  narrower replacement, update the external CI secret, and audit recent
  deployments.

A rollback is not containment for an exposed key or value. Revoke and rotate
first, then restore a known-good deployment.

## Security checklist

- Use different dotenc keys for Pages and Workers, and for production and
  preview when preview code has a broader author set.
- Grant each provider key only to the encrypted environment it builds.
- Keep `DOTENC_PRIVATE_KEY_BASE64` in build secrets, never in source,
  `wrangler.jsonc`, `wrangler.toml`, or plaintext variables.
- Do not print decrypted values, run `env`, or enable shell tracing with
  `set -x` in a secret-bearing step.
- Do not write decrypted `.env`, `.dev.vars`, or JSON secret files into the
  repository, `.wrangler`, publish output, caches, or artifacts.
- Treat intentionally public client variables as public; frameworks may inline
  them into JavaScript or static assets.
- Pin dotenc and Wrangler through the project's package manifest and lockfile.
- Restrict Cloudflare API tokens to the required account and edit permissions.

## Troubleshooting

- `No private keys found`: the bootstrap key is missing, malformed, or attached
  to the wrong Pages environment or Workers build trigger.
- `Environment not found`: `DOTENC_ENVIRONMENT` selected an encrypted
  environment that is not present in the checked-out revision.
- `Permission denied`: the provider public key exists but was not granted to
  the selected environment.
- Pages build works but the key appears in a Function binding: Pages variables
  span build and runtime. Remove the key, rotate it, and move the build to
  Direct Upload.
- Worker preview decrypts production: stop the build, revoke that key's
  production grant, and configure a preview-only identity on the
  non-production trigger.

## References

- [Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)
- [Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/)
- [Pages Functions bindings and secrets](https://developers.cloudflare.com/pages/functions/bindings/)
- [Pages rollbacks](https://developers.cloudflare.com/pages/configuration/rollbacks/)
- [Workers Builds configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)
- [External CI/CD authentication](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)
- [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Workers rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)
- [Wrangler Workers commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/)
