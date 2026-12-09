# Security

This document describes the security model, cryptographic design, and operational security practices of dotenc.

## Table of Contents

- [Threat Model](#threat-model)
- [Cryptographic Design](#cryptographic-design)
  - [Envelope Encryption](#envelope-encryption)
  - [Algorithms](#algorithms)
  - [Data Key Lifecycle](#data-key-lifecycle)
- [Key Material Handling](#key-material-handling)
  - [Private Key Isolation](#private-key-isolation)
  - [Temporary File Security](#temporary-file-security)
  - [File Permissions](#file-permissions)
- [Input Validation and Injection Prevention](#input-validation-and-injection-prevention)
- [Access Control Model](#access-control-model)
- [Operational Flow](#operational-flow)
- [VS Code Extension Trust Model](#vs-code-extension-trust-model)
- [Installation Script Trust Model](#installation-script-trust-model)
- [Linux Package Repository Trust Model](#linux-package-repository-trust-model)
- [OCI Image Trust Model](#oci-image-trust-model)
- [GitHub Actions Trust Model](#github-actions-trust-model)
- [Build Runtime](#build-runtime)
- [Known Limitations](#known-limitations)
- [Development and publishing dependencies](#development-and-publishing-dependencies)
- [Vulnerability Reporting](#vulnerability-reporting)

---

## Threat Model

dotenc is designed to protect secrets at rest in a Git repository. Its security model assumes:

**Trusted repository writers:** Anyone allowed to merge or otherwise write Git
state is trusted to create, replace, and roll back dotenc envelopes and public
keys. Git permissions, review policy, and history are the authorship and change
integrity layer. dotenc does not add an envelope signature whose trust root is
independent of the repository.

**Protected against:**
- An attacker who can read the repository (including all `.enc` files and public keys in `.dotenc/`) but does not have access to any authorized SSH private key
- Forwarding dotenc bootstrap keys/passphrases or allowing decrypted
  process-control variables to silently take over a wrapped command
- Modification of a given AES-GCM ciphertext without its data key
- Path traversal or command injection via user-supplied names and editor configuration
- Plaintext, wrapped-key, private-key-path, and raw provider-error disclosure
  through `dotenc doctor` reports; diagnostic inputs and output are bounded and
  redacted as described under [Read-only Diagnostics](#read-only-diagnostics)

**Not protected against:**
- An attacker who has already obtained an authorized SSH private key
- Secrets that were previously exposed before being stored in dotenc
- Secrets known to a user before their access was revoked (see [Access Control Model](#access-control-model))
- A trusted Git writer replacing an entire valid envelope, recipient list, or
  public key, or replaying an older valid Git revision
- A compromised machine where decryption takes place (memory forensics, malicious processes)
- Passphrase-protected keys when no passphrase source is provided — dotenc does not prompt interactively for passphrases; see [Known Limitations](#known-limitations)
- Treating a successful `dotenc doctor` data-key probe as authentication of the
  encrypted environment content or as a substitute for an actual `run`/`dev`
  load

---

## Cryptographic Design

`dotenc key add` accepts single-line OpenSSH public keys for Ed25519 and RSA
(2048 bits or larger). It validates the key and stores the public component
as SPKI PEM in `.dotenc/<name>.pub`. Importing a key leaves the recipient lists in
existing encrypted environments unchanged.

### Envelope Encryption

dotenc uses envelope encryption: each environment has a single randomly generated **data key**, and that data key is individually encrypted for each authorized user using their SSH public key.

```
Environment secrets
        │
        ▼ AES-256-GCM (data key + version-specific AAD)
        │
Encrypted ciphertext (.env.*.enc)

Data key
        │
        ├─▶ ECIES encrypt (Ed25519 public key) → stored in .env.*.enc
        └─▶ RSA-OAEP encrypt (RSA public key)  → stored in .env.*.enc
```

This means:
- Only authorized users can decrypt the data key, and therefore the environment
- Adding or revoking access generates a fresh data key, re-encrypts the environment contents, and wraps the new key for every remaining or newly authorized recipient
- Rotating the data key generates a new random key and re-encrypts all environment contents

### Algorithms

| Operation | Algorithm | Parameters |
|-----------|-----------|------------|
| Environment encryption | AES-256-GCM | 96-bit random IV, 128-bit auth tag |
| Additional Authenticated Data | v3 authenticates a stable UUID, v2 the logical name, v1 has no AAD | v3 permits byte-identical moves, including across logical names |
| Data key encryption (Ed25519 keys) | ECIES (`eciesjs` 0.4.x, `ellipticCurve: "ed25519"`) | Ed25519 Edwards-point key agreement + HKDF-SHA256 + AES-256-GCM |
| Data key encryption (RSA keys) | RSA-OAEP | SHA-256 |
| Supported public key types | Ed25519, RSA ≥ 2048-bit | ECDSA and DSA are rejected |

Ed25519 SSH keys are used in the library’s Edwards-curve mode; they are not
converted to X25519 keys. This documents the existing envelope format and does
not change the cryptographic scheme or stored ciphertext compatibility.

**IV generation:** A fresh 12-byte random IV is generated for every encryption operation using Node.js `crypto.randomBytes()`. IVs are never reused.

**Ciphertext integrity:** AES-256-GCM detects modification of a ciphertext, auth
tag, IV, or the version-specific AAD relative to that envelope's data key. This
does not establish who authored a complete replacement envelope: a trusted Git
writer who can replace the envelope and its wrapped data key remains inside the
threat model's trust boundary.

CLI 0.16.0 introduced v3 for new files. Earlier CLIs cannot read v3. Each file gets a public, canonical lowercase UUIDv4 from
`node:crypto.randomUUID()`. AES-256-GCM authenticates the ASCII bytes of
`dotenc:env:v3`, one zero byte, and the 36 ASCII bytes of the hyphenated ID.
The ID persists across edits, data-key rotation, and access changes. Altering
it alone fails authentication. A complete valid file can be moved from staging
to production and will decrypt for any of its recipients. Selection of the
intended file relies on trusted repository writers, Git review, and deployment
configuration. Copies and older revisions carry the same ID.

Legacy v2 authenticates the UTF-8 logical environment name. V1 (including an
absent version) uses no AAD. Reads use only the declared format. A changed
interactive edit or a legacy rename authenticates the old contents before
migration. A full plaintext replacement via stdin, as used for editor saves,
encrypts the supplied content for the recipients using their public keys.
Rotation and access management retain v2 on existing v2 files.

### Data Key Lifecycle

1. Creating, editing, encrypting, rotating, granting, or revoking access generates a new 32-byte random data key
2. The data key is encrypted for each authorized public key and stored in the `.enc` file header
3. The data key is never written to disk in plaintext
4. Encryption and decryption data-key buffers are explicitly zeroed in `finally` blocks after use, including failure paths

Zeroing reduces the lifetime of the owned mutable buffers. It cannot guarantee
erasure of copies made by JavaScript, the crypto provider, the OS, or immutable
plaintext strings.

---

## Key Material Handling

### Private Key Isolation

**Filesystem SSH private keys stay in `~/.ssh/`** — dotenc reads existing keys
in place and never moves them elsewhere. Public-only selection flows derive and
store only `.dotenc/<name>.pub`. Optional passwordless and 1Password local-copy
flows create a new `~/.ssh` file only after explicit user confirmation.

**1Password SSH private keys are memory-only by default** — when the installed `op`
CLI exposes configured accounts, dotenc can discover SSH Key items through
their public metadata. Interactive `dotenc init` and `dotenc key add` defer that
discovery until the user explicitly chooses the 1Password action; local key
selection in those pickers does not invoke `op`. When decryption finds only
passphrase-protected local keys and no cached provider match, dotenc reports the
passphrase guidance before provider discovery. Accounts are addressed by
complete `account_uuid`; vaults and items are addressed by stable IDs. Those
commands read only the ID-addressed `public_key` field during discovery; they do
not request a full item or private field during discovery or ordinary selection.
Selecting a 1Password key caches only
its canonical fingerprint and opaque account, vault, and item IDs in the
user's machine-local locator cache. If decryption has no matching
environment or filesystem key, dotenc retrieves exactly one
fingerprint-matched private key with `op read --account ...` through a pipe. It
first checks the locator cache, avoiding account and item discovery after a
successful selection or use. It validates the retrieved key's fingerprint
before use. Private key material is never stored in the locator cache, logged,
or added to a child process environment or argument.
A decryption batch reuses a fingerprint-verified in-memory provider key by its
canonical fingerprint, including across environments with different recipient
sets. The command that creates the shared decryption context owns its cleanup
and releases those batch references immediately after the decryption handoff;
they are never forwarded to a wrapped command. Authorization and session scope
remain controlled by the 1Password CLI and desktop app.

After an interactive 1Password selection, dotenc explains the trade-off and
defaults to keeping the private key provider-managed. If the user explicitly
confirms the local-copy option, dotenc retrieves and independently
fingerprint-verifies the returned OpenSSH key, and creates a
non-conflicting `~/.ssh/id_<algorithm>_1password_<fingerprint>` file. The SSH
directory is mode `0700`; the key file is created exclusively with mode `0600`.
Item titles never become paths, existing files are never overwritten, and a
failed write removes only a file created by that attempt before continuing with
locator-only behavior. The exported key buffer is cleared on every exit path,
including path-selection failure. This opt-in removes future 1Password authorization and
latency for that identity, but expands private-key exposure to persistent local
storage.

The built-in SSH public- and private-key fields are addressed by their stable
`public_key` and `private_key` IDs, not by language-dependent display labels.

`op` is invoked directly with an argument array, never through a shell.
Structured output is schema-checked, bounded, and subject to a timeout;
arbitrary stdout and stderr are not included in diagnostics. Buffered private
key output, including chunks delivered after a timeout or output-limit failure,
is overwritten before release. OpenSSH parsing also clears decoded key buffers
and temporary DER copies. The `op` child receives a sanitized copy of the
process environment with every `DOTENC_PRIVATE_KEY*` bootstrap variable
removed, while retaining the ordinary user and 1Password environment needed by
the installed CLI.

Account, vault, and item IDs are local metadata and are never persisted in
project files. The locator cache stores only `fingerprint -> accountId, vaultId,
itemId` entries under `~/.cache/dotenc` (or the applicable XDG/Windows cache
root), with `0700` directories and `0600` files. Entries use a bounded,
versioned schema and atomic replacement. No private or public key, item or vault
name, account URL, project path, negative result, or authorization decision is
cached. The cache is treated as untrusted and disposable: every retrieved
private key is fingerprint-verified, and invalid or mismatched locators are
evicted. Transient CLI, timeout, and authorization failures preserve the
locator and fail closed for the current operation without a full provider scan,
so a later process can retry the direct lookup.

**In-memory zeroing:** After the private key is used to decrypt the data key, the raw key bytes are explicitly overwritten with zeros before being released:

```typescript
// cli/src/helpers/decryptDataKey.ts
let rawSeed
try {
    rawSeed = extractEd25519PrivateSeed(privDer)
    return eciesDecrypt(rawSeed, encryptedDataKey)
} finally {
    rawSeed?.fill(0)  // zero Ed25519 seed bytes when extraction succeeded
    privDer.fill(0)   // zero DER-encoded private key buffer
}
```

The exported PKCS#8 DER buffer is cleared even when structural seed extraction
rejects the encoding.

**Provider bootstrap keys:** CI and provider runners should store bootstrap
private keys as `DOTENC_PRIVATE_KEY_BASE64`, a base64-encoded private key file.
`DOTENC_PRIVATE_KEY` with raw private key text remains supported for backwards
compatibility. Passphrase-protected bootstrap keys use
`DOTENC_PRIVATE_KEY_PASSPHRASE` with either format.

**Child process isolation:** `dotenc run` and `dotenc dev` construct the child
environment only after decrypting and validating every selected overlay.
Bootstrap material and dotenc controls are stripped from the final merged
environment, including `DOTENC_PRIVATE_KEY_BASE64`, legacy
`DOTENC_PRIVATE_KEY`, `DOTENC_PRIVATE_KEY_PASSPHRASE`, and `DOTENC_ENV`.
Decrypted names beginning with `DOTENC_` are reserved and cannot reintroduce
those values. After `op read` returns, the retrieved 1Password private key stays
inside the dotenc process and is never forwarded to the wrapped command.

Variables that can alter executable resolution, runtime loaders, shell startup,
or GitHub Actions control files are rejected before spawn. Only non-reserved
loader/runtime names can be explicitly allowed one exact name at a time; dotenc
and GitHub control names have no override. See [Input Validation and Injection
Prevention](#input-validation-and-injection-prevention) for the list and
override contract.

### Temporary File Security

`dotenc env edit` decrypts the environment into a temporary file for editing. This file is handled as follows:

- The plaintext file is created with mode `0o600` inside an OS-created
  temporary directory.
- It is overwritten with zeros best-effort before deletion, reducing
  straightforward filesystem recovery:

```typescript
// cli/src/commands/env/edit.ts
await secureEraseFile(tempFilePath)
```

- Ordinary failures, including editor discovery, launch, nonzero exit, and
  temporary-file write failures, run cleanup before the command exits nonzero.
- Signal handlers for `SIGINT` and `SIGTERM` perform the same best-effort
  overwrite before exit. Filesystem snapshots, copy-on-write storage, flash
  wear leveling, abrupt process termination, and editor backups can still
  retain plaintext; this is not a physical-erasure guarantee.

The OpenSSH passphrase fallback creates a mode-`0o700` temporary directory, a
mode-`0o600` private-key copy, and a mode-`0o700` fixed askpass helper. The
passphrase is sent through a mutable stdin buffer rather than written to a
passphrase file or process argument; the buffer and unlocked key bytes are
overwritten after use. Temporary key/helper files are logically overwritten,
synced, and removed best-effort. Filesystem snapshots, copy-on-write storage,
and flash wear leveling can retain older blocks, so this is exposure reduction,
not a physical-erasure guarantee.

### File Permissions

| Resource | Mode | Notes |
|----------|------|-------|
| SSH key directory (`~/.ssh/`) | `0o700` | Created if absent |
| Confirmed local SSH private-key copies | `0o600` | Created exclusively; never overwrite an existing path |
| Home configuration directory (`~/.dotenc/`) | `0o700` | Enforced when configuration is read or written on POSIX |
| Home configuration (`~/.dotenc/config.json`) | `0o600` | Enforced when configuration is read or written on POSIX |
| Temporary plaintext files | `0o600` | Best-effort overwrite before deletion; no physical-erasure guarantee |
| `.env.*.enc` files | Default umask | Encrypted; safe to be world-readable |
| `.dotenc/*.pub` files | Default umask | Public keys; intentionally public |

Encrypted environment reads reject a symbolic link in the final file component
and compare the opened file's device and inode with the inspected path. This
prevents a project-controlled `.env.*.enc` symlink from selecting a valid
same-named envelope outside the project during `run` or `dev`. The `textconv`
raw-content fallback applies the same bounded file-open guard before emitting
content. Directory ancestors remain part of the caller's filesystem trust
boundary.

The operating system's resolved home directory is the trust anchor for home
configuration. dotenc rejects a symlink or non-standard file at the managed
`~/.dotenc` directory or `config.json` component. On POSIX, it also opens the
directory and file with no-follow semantics and applies permissions through the
opened handles, preventing ordinary final-component symlink substitution.
Node does not expose Windows' reparse-point no-follow primitive or a directory-
relative `open` primitive. Home configuration therefore fails closed on
Windows before resolving, reading, creating, changing permissions on, or
writing either managed path. Editor selection can still use `EDITOR`, `VISUAL`,
and the platform default, but `dotenc config` persistence is unavailable on
Windows until the runtime exposes an equivalent safe primitive.

---

## Input Validation and Injection Prevention

**Environment and key names** are validated with a strict whitelist — only alphanumeric characters, dots, hyphens, and underscores are accepted. The values `.` and `..` and Windows reserved names (`CON`, `NUL`, `COM1`, etc.) are explicitly rejected.

**Public keys** stored in `.dotenc/*.pub` must be canonical, public-only SPKI
PEM. Private-key PEM, trailing data, non-canonical DER, and unsupported key
types are rejected. Keys are also validated before wrapping:
- RSA keys shorter than 2048 bits are rejected
- RSA modulus length must be available from the runtime key metadata
- ECDSA and DSA keys are rejected (unsupported)
- Ed25519 keys are accepted as preferred

Ed25519 SPKI and PKCS#8 values are parsed structurally. dotenc extracts the
public point and private seed from their DER BIT/OCTET STRING fields instead of
assuming that key bytes occupy the last 32 bytes of an encoding.

**Encrypted envelopes** read by CLI environment commands use a shared strict
bounded parser. The redacted diff action retains a separate bounded batch/report
parser for its action input contract. Both reject files over 1 MiB, JSON nesting
deeper than 16 levels, more than 256 recipients, unknown or duplicate fields,
duplicate recipient names or fingerprints, control characters, non-canonical
base64, unsupported versions, and oversized metadata or wrapped-key fields
before decryption. V3 requires a canonical UUIDv4. Legacy v1/absent and v2 reject the ID field.

**Editor commands** (from `$EDITOR`, `$VISUAL`, or `dotenc config editor`) are checked against a shell metacharacter denylist (`$`, `` ` ``, `(`, `)`, `;`, `|`, `<`, `>`, `&`, `!`, newlines) before use. Explicit `dotenc config editor` values are also rejected at configuration time. The editor is executed via `spawnSync` with arguments as an array, not through a shell, so shell interpolation does not occur. The configured editor and its arguments are nevertheless trusted local input and may activate editor-native behavior.

**Child command execution** (`dotenc run`, `dotenc dev`) uses `spawn()` with the command and arguments as separate values, never concatenated into a shell string.

**Decrypted environment content** is parsed with Node's built-in `node:util.parseEnv` parser before variables are passed to child processes.

**Process-control variables** from decrypted content are blocked by default.
Case-insensitive exact matches include `PATH`, `PATHEXT`, `COMSPEC`,
`NODE_OPTIONS`, `NODE_PATH`, `BASH_ENV`, `ENV`, `PYTHONPATH`, `PYTHONHOME`,
`PERL5OPT`, `PERL5LIB`, `PERLLIB`, `RUBYOPT`, `RUBYLIB`,
`JAVA_TOOL_OPTIONS`, `JDK_JAVA_OPTIONS`, `_JAVA_OPTIONS`, and
`PHP_INI_SCAN_DIR`; the `LD_*` and `DYLD_*` prefixes are also blocked. The
GitHub Actions control names `GITHUB_ENV`, `GITHUB_OUTPUT`, `GITHUB_PATH`,
`GITHUB_STATE`, and `GITHUB_STEP_SUMMARY`, plus every decrypted `DOTENC_*`
name, are reserved and cannot be overridden. The CLI reports names only, never
values. A caller with an exceptional trusted workflow may opt in one exact
non-reserved name at a time with repeatable `--allow-process-env <name>` flags;
no wildcard exemption is provided. An allowed variable is still taken from
decrypted content only when present there. Bare commands are resolved against
the original parent `PATH` before the child environment is assembled, so an
allowed decrypted `PATH` cannot redirect dotenc's initial executable selection.

**Website development requests** are resolved against the explicit `public/`
and `src/` roots. URL-encoded pathnames are decoded once, malformed encodings
and null bytes are rejected, and both lexical and canonical paths are checked
against the selected root. Symlinks that resolve outside a static root are
rejected before the development server reads a file.

**README demo artifacts** use a fixed scene-name allowlist before constructing
recording, temporary-render, or published asset paths.

**Local E2E coverage artifacts** remain inside the named non-root test
container while tests run. The Docker client then copies them into a host-owned
directory created with mode `0700`, and an exit trap removes the temporary
container. This avoids granting broader host write access just to collect
coverage.

---

## Access Control Model

Access in dotenc is enforced cryptographically, not by policy:

- A user who is not in the authorized list for an environment cannot decrypt that environment's data key, and therefore cannot read the secrets
- Granting access decrypts the current contents, generates a fresh data key, re-encrypts the contents, and wraps the new key for the authorized recipient set including the new user
- Revoking access decrypts the current contents, generates a fresh data key, re-encrypts the contents, and wraps the new key only for remaining recipients (requires the revoking user to have decrypt access)

**Important limitation:** Revoking access changes the current environment files;
it does not invalidate secrets already seen by the revoked user or rewrite old
envelopes retained in Git history, clones, mirrors, caches, or backups. A holder
of the revoked private key may still decrypt historical ciphertext addressed to
it. Complete offboarding requires rotating the affected external secrets (API
keys, database passwords, etc.) and removing repository access. If policy
requires removing historical ciphertext, rewrite or purge retained history and
require fresh clones, while assuming previously copied data remains readable.

Grant and revoke operations change Git-tracked files. Once committed, they are
reviewable in the repository history subject to that repository's writer,
branch-protection, and history-retention policy.

`dotenc auth purge <alias>` resolves the target `.pub` file to its canonical
fingerprint and treats every project alias with that fingerprint as the same
identity. Before changing anything, it validates every discovered envelope in
the current project tree, rejects a revocation that would leave zero recipients,
and proves every affected envelope decryptable. It then rewrites affected
envelopes, rescans the current tree, and removes all matching public-key aliases
only after the fingerprint is absent everywhere. An unreadable envelope, failed
rewrite, or failed verification returns non-zero and retains the public key for
a safe retry; a partial rewrite is possible but is never reported as successful.
The command does not modify historical Git objects or copies outside that tree.

---

## Operational Flow

### Project Root Resolution

To find project public keys, dotenc searches the current directory and its
ancestors for the nearest project `.dotenc/` directory. Project discovery
skips `~/.dotenc/`, which holds user configuration. Both `auth grant` and
`auth revoke` resolve the named key in that project and update the encrypted
environment in the current directory. First-time `dotenc init` creates the
project in the current directory.

### Initialization and Clone-Local Git Integration

On first initialization, dotenc registers the selected public key and creates
the encrypted `development` and `personal.<name>` environments. If a plaintext
`.env` is migrated, it is removed only after the encrypted development
environment has been created successfully. New environment files use
exclusive, no-clobber writes, so a file that appears concurrently cannot be
overwritten.

When `dotenc init` detects an existing project, it performs Git setup only: it
configures `diff.dotenc.textconv=dotenc textconv` and
`diff.dotenc.cachetextconv=false` in that clone's local Git configuration, and
ensures the repository's `.env.*.enc diff=dotenc` attribute. The exact legacy
`*.enc diff=dotenc` marker is migrated without changing other user-owned
attributes. It does not prompt for or modify identities, keys, encrypted
environments, access rules, or a local plaintext `.env`. The Git subprocess
result is checked before `.gitattributes` is changed, so a configuration
failure aborts without reporting success or leaving a tracked attribute
change.

The `textconv` Git diff driver checks environment-provided and filesystem keys,
then may use a previously verified machine-local 1Password locator. It never
runs full account or item discovery. A warm locator can invoke one bounded
`op read` and trigger 1Password's native authorization dialog; the returned key
must match the environment fingerprint. On a cold, failed, stale, declined, or
mismatched cache lookup, `textconv` emits the raw encrypted content for Git
instead. Git textconv output caching is explicitly disabled because persisting
its plaintext output would violate dotenc's key and secret handling guarantees.
The clone-local command uses the `dotenc` executable resolved from the
developer machine's `PATH`; local executable resolution is therefore part of
the trusted-machine boundary.

### Hierarchical Environment Loading

`dotenc run` and `dotenc dev` support a hierarchical merge model for monorepo projects:

1. The ancestor chain from the project root to the invocation directory is computed.
2. For each requested environment name, dotenc scans every directory in the chain (root → local) for a `.env.${name}.enc` file.
3. Variables from deeper (more local) files override variables from shallower (root) files for the same name.
4. Missing files at any level are silently skipped — only existing files that fail to decrypt cause an error.

The `--local-only` flag narrows decryption scope to the current directory only, bypassing ancestor scanning entirely.

### Personal Development Profiles

`dotenc dev` always requires the `development` environment. It discovers only
`.env.personal.<profile>.enc` files along the effective ancestor chain, groups
same-named layers, and tests every layer with the existing fingerprint-based
private-key decryption context. Public-key aliases are display metadata and
never select a namespaced `personal.<profile>` profile.

One accessible profile is selected automatically. Several accessible profiles
prompt in a TTY and require `--profile <name>` in non-interactive use; an
explicit `--profile alice` means `personal.alice`. With no personal files,
`dev` runs `development` alone. A requested missing/inaccessible profile, or a
discovered set with no accessible profile, warns and continues with
`development`; `--strict` makes the personal failure fatal. Failure to load the
required `development` environment is always fatal.

This namespace transition is deliberately not inferred from public-key names.
When no namespaced profile is selected, `dev` may emit a read-only warning for
an accessible unprefixed environment that matches the former convention. It
never loads or mutates that candidate. The legacy hint requires the exact
project-root `.dotenc/<name>.pub` alias to parse and validate, its fingerprint
to appear as a recipient in every effective `.env.<name>.enc` layer, and every
layer to decrypt and authenticate successfully. Unprefixed environments remain
valid explicit environments—for example, `dotenc run -e alice` continues to
load an environment genuinely named `alice`.

Legacy public-key aliases are optional hints. `dev` reads at most 64 candidate
aliases, each from a regular, non-symlink file of at most 64 KiB in a real
`.dotenc/` directory. Unsafe or excessive aliases are ignored; no alias
selects or loads a profile. The required `development` environment is handled
separately.

Migration is explicit:

```bash
dotenc env rename alice personal.alice
dotenc env rename alice personal.alice --all-layers
```

The default operates only in the current directory. `--all-layers` preflights
and migrates the source layers in the effective
project-root-to-current-directory chain; it does not recurse through sibling
packages. The command requires confirmation in a TTY and requires `--yes` in
non-interactive use. `--yes` suppresses only confirmation and does not weaken
validation.

On v1/v2 sources this operation authenticates the source and writes a v3
destination with a new ID and IV. It preserves the data key and all recipient
entries, including wrappers whose public keys are unavailable locally. On v3
sources it preserves the exact bytes, including the ID, without unwrapping a
key. Each destination inode is created inside a private same-parent quarantine
and published by an exclusive hard link. Its private recovery link remains
until source cleanup completes. The destination bytes, permissions, and schema
are verified before and after source quarantine. Migrated destinations are
also decrypted and compared with the original plaintext. Source identity, content, and permissions are rechecked
on the quarantined inode before any source inode is deleted; this prevents a
concurrently replaced live path from being mistaken for the object validated
during preflight. Before releasing the destination recovery link, dotenc proves
that the live path still names the verified inode or restores that inode with an
exclusive link. A plain filesystem rename of a version 2 envelope fails
authentication because it retains the old AAD.

On Windows, Node does not expose portable `O_NOFOLLOW` or directory `fsync`
semantics. The rename path still performs link/type and opened-handle identity
checks and uses exclusive hard-link publication, but it cannot make the same
POSIX no-follow and crash-durability claims.

No filesystem transaction spans several directories. In an `--all-layers`
migration, every destination is verified before any source cleanup. A failure
during destination creation or verification retains all sources and triggers
best-effort removal of destinations created by that invocation; failed rollback
may leave both source and destination and is reported. If an unexpected object
blocks exclusive source restoration, or quarantine restoration cannot be
proven, the affected quarantine path is reported and every verified destination
is kept as a redundant recovery copy. The same preservation rule applies if a
source disappears before it can be moved into quarantine: dotenc reports the
unresolved source path and keeps the verified destination. If a missing live
destination cannot be exclusively restored, its private recovery path is kept
and reported instead of being deleted. If source cleanup fails partway, all
verified destinations remain, sources already removed are not automatically
recreated, and undeleted sources remain at their old or reported quarantine
paths. The command exits non-zero and reports the exact paths so the operator
can finish source removal or restore tracked sources from Git and remove the
destinations. Git cannot
restore an untracked source; if its cleanup already succeeded, the verified
destination is the remaining encrypted copy.

### Read-only Diagnostics

`dotenc doctor` treats repository envelopes, filenames, local Git metadata,
home configuration, and private-key inputs as untrusted diagnostic evidence.
It uses bounded file counts, byte sizes, directory traversal, JSON depth, key
counts, and path normalization; rejects symlinks or non-regular files where a
stable regular file is required; and marks the report incomplete instead of
continuing past a failed bound. Incomplete evidence exits `2` and must not be
converted into confident recovery advice.

The default diagnostic scan is read-only and offline. It does not edit keys, encrypted
environments, Git configuration, attributes, home configuration, the index, or
the worktree. It does not fetch Git history, invoke a key provider, open an
authorization prompt, or write/remove provider locator-cache entries. Recovery
commands are inert argv arrays in the report; doctor never executes them.
Local Git subprocesses inspect only the existing worktree, configuration,
attributes, and object database.

Human recovery rendering uses POSIX literal quoting on Unix-like systems and
explicitly labeled PowerShell literal quoting on Windows. Versioned JSON keeps
the canonical command as an argv array so automation never has to parse or
execute a rendered shell string.

For access checks, doctor parses bounded envelopes and tries every matching
local recipient/private-key fingerprint pair until one unwraps a 32-byte data
key. Every returned data-key buffer is explicitly zeroed. Passphrase-protected
or otherwise unsafe local key inputs are not decrypted through the temporary
key-file path; they make offline access inconclusive. A matching cached
1Password locator also makes access inconclusive because doctor reads only
bounded locator presence and never calls `op`. Passwordless local private keys
necessarily enter process memory for the unwrap, inside the same
developer-machine trust boundary as ordinary decryption.

The diagnostic scan never decrypts `encryptedContent`, materializes dotenv variables, or
reads a plaintext `.env` file's contents. It inspects only plaintext filenames,
file type, and local Git tracked/ignored state. JSON and human reports exclude
plaintext names and values, plaintext contents, ciphertext, wrapped keys,
private-key material and paths, provider IDs, and raw exceptions. Rendered file
paths are normalized project-relative paths; unsafe or unrepresentable paths
make the evidence incomplete.

This data-key-only design has an explicit tradeoff: a successful 32-byte unwrap
proves that one stored wrapped-key copy is usable by a matching local private
key. Authenticating the AES-GCM content and its version-specific AAD requires decryption. Actual content decryptability is established only by a command that loads
the environment. Likewise, offline recovery is limited to complete local Git
evidence. With shallow, absent, unreadable, or incomplete history, doctor does
not fetch or guess; recovery command arrays remain absent or empty. A fresh
personal-environment creation command is suggested only after complete,
non-shallow local history finds no recoverable revision, and the finding states
that creation starts empty and cannot recover prior values.

### Deployment Artifact Diagnostics

`dotenc doctor artifacts <dir>` is a separate, content-reading diagnostic for a
generated build or publish directory. It does not decrypt dotenc environments
or read arbitrary process-environment values. It always searches artifact bytes
for known dotenc bootstrap variable names and compares any currently active
bootstrap values in literal and supported encoded forms. Additional application
values are compared only when their environment-variable names are explicitly selected with repeatable
`--secret-name` options. Selected and active bootstrap values must encode to
between 8 bytes and 1 MiB; values outside that range make the invocation
incomplete instead of being silently skipped or treated as high-confidence
matches.

The report never contains the selected names or values, matched bytes, file
contents, private-key material, or absolute paths. It emits only typed generic
finding categories, counts, and normalized paths relative to the selected
artifact directory. Paths containing a known name or value representation are
omitted, including paths attached to incomplete-scan findings. Temporary
pattern, chunk, and overlap buffers are best-effort zeroed after use; JavaScript strings inherited from the process
environment remain subject to the runtime's ordinary memory lifecycle.

The scanner compares selected and bootstrap values literally and in common
JSON/JavaScript escaped-string, URI-component percent-encoded, base64 (padded
and unpadded), base64url, lower/uppercase hexadecimal, and fully Unicode-escaped
forms. Transformations are finite and non-recursive; the aggregate pattern
budget is 16 MiB, and exceeding it is an invalid invocation (exit `2`).

The scanner fails on supported selected or bootstrap value matches, plaintext
`.env` filenames, and recognizable OpenSSH or PEM private-key headers. A
variable-name match is a warning because bundled code may intentionally refer
to a runtime-injected value. `--strict` promotes warnings to exit `1` for CI.
The scanner is a byte-pattern defense, not an entropy classifier. Arbitrary
fragmentation, mixed/nested encodings, encryption, unsupported transformations,
and unknown containers can evade it and require provider-specific review.

Gzip is identified by suffix or magic bytes, and Brotli by `.br` suffix.
Before Brotli decoding, the scanner requires the runtime error constant
`BROTLI_DECODER_ERROR_FORMAT_BLOCK_SWITCH` added with the CVE-2026-111497 fix
(Node22.23.4/24.22.1/26.12.1 and Bun1.4.4). This capability check recognizes
vendor backports that expose the fix without relying on a version string. A
runtime without that marker skips Brotli decoding and reports an incomplete
scan (exit`2`); gzip/plain-file scanning continues. Byte limits alone do not
protect against native decoder memory corruption. Use a patched runtime or
scan unpacked assets. This does not gate ordinary run/dev commands or change
the informational npm OpenSSL notice.
Decompression uses the runtime's bounded zlib APIs in memory, with at most
16 MiB compressed input and 32 MiB expanded output per file, also bounded by
the remaining overall byte budget. Raw and expanded bytes both count toward
the 512 MiB total. Recognized ZIP, tar, 7z, RAR, bzip2, xz and zstd containers,
nested compression, malformed streams, and exceeded bounds make the scan
incomplete even without `--strict`. No archive members are extracted or
executed. Unlabelled Brotli and unrecognized containers are not detected by
magic; inspect unpacked output before packaging. Decoder-owned internal memory
and generated strings follow runtime memory management; owned input/output
buffers are best-effort zeroed. Failed decoders conservatively consume their full
output allowance from the shared budget; successful byte counts remain separate
from that reservation.

Scan a trusted build directory after all writers have stopped; the checks are
not a filesystem snapshot or a sandbox against concurrent adversarial ancestor
replacement. The root must be a real directory. Nested symlinks and non-regular
entries are never followed; they make the scan incomplete. Regular files are opened with
no-follow and non-blocking flags where supported, checked against their initial
device and inode, streamed in bounded chunks, and checked again for size and
identity changes. Directory enumeration stops at the entry bound without first
materializing the whole directory. Traversal limits directories, directory entries, total
entries, files, individual file bytes, total bytes, selected secret names, and
reported paths. Any unsafe entry, race, read failure, or exceeded bound makes
the report incomplete and exits `2` instead of producing a clean result.

### Explicit format migration

`dotenc doctor migrate` authenticates each selected legacy file using its
original format and logical name. It encrypts the same plaintext in memory
with a fresh UUIDv4 and IV, preserves the data key and all recipient wrappers,
and atomically replaces the source after checking for changes. Migration uses
an authorized decryption key and may access the configured 1Password provider.
Each successfully saved file can be used immediately. Doctor reports failed
files by project-relative path and returns a nonzero exit status.
`dev` and `run` issue a migration hint on stderr when loading legacy files.

### Duplicate environment IDs

Doctor groups valid v3 headers by ID within its selected filesystem scope
and reports the conflicting paths. Use `--all` to include sibling directories.
This check requires no decryption and does not establish header authenticity.
Choose which instance keeps the ID. `dotenc env reidentify -- <name>` authenticates
the selected copy, assigns a fresh UUIDv4, and re-encrypts it with a new IV
while preserving its data key, recipient wrappers, and plaintext. The command
changes object identity only. Existing holders retain their access.

### Recursive Environment Discovery

Batch operations (`env rotate --all`, `auth purge`) recursively walk the project tree to find all `.env.*.enc` files. The following directories are explicitly excluded from this walk to avoid processing build artifacts or dependency caches: `node_modules`, `.git`, `dist`, `build`, `.next`, `coverage`, `vendor`.

### AAD and Multi-Level Environments

Each v3 layer gets its own stable UUID, including layers with the same name.
Moving a layer preserves its AAD. Its new location determines its place in the merge order.

For version 2 envelopes, the **Additional Authenticated Data (AAD)** used during
AES-256-GCM encryption is the environment name only, not the file path. This
means same-named environments at different directory levels (for example, a
`staging` environment at the project root and one in `packages/web`) use the
same AAD value. They are treated as independent encrypted files that happen to
share a logical name, consistent with the hierarchical merge semantics
described above. Renaming a v2 file to a different environment name without
decrypting and re-encrypting it fails authentication. Legacy version 1/absent
envelopes do not have this binding.

---

## VS Code Extension Trust Model

The [standalone extension repository](https://github.com/dotenc/vscode-extension)
owns the extension's source and release workflow. The CLI installer uses
`dotenc.dotenc-vscode-extension` for editor deep links and workspace recommendations.

The extension declares untrusted workspaces unsupported and gates its tree,
filesystem, decrypt, encrypt, rotate, delete, install, version, and update paths
on VS Code Workspace Trust. It does not execute the dotenc CLI while a
workspace is untrusted.

`dotenc.executablePath` and `dotenc.autoViewDecrypted` are machine-scoped. The
implementation reads only default or user/machine configuration and ignores
workspace and folder overrides defensively. Automatic decrypted view remains
enabled by default for developer experience, but only in a trusted workspace.
The first actual dotenc CLI operation starts the update check lazily; ordinary
extension startup does not spawn the CLI. Version, update, and install helpers
run from the extension directory rather than a workspace-controlled current
directory.

Opening a decrypted view materializes plaintext in VS Code's editor memory.
Unsaved dirty content can also be persisted by VS Code's hot-exit/backup
machinery, depending on editor settings and shutdown behavior. dotenc's custom
document scheme is not itself a claim that VS Code Local History stores the
document. Treat the editor profile and its backup storage as part of the
trusted machine, save or discard sensitive edits deliberately, and use
`Open Encrypted Source` when plaintext display is unnecessary.

---

## Installation Script Trust Model

The README and VS Code extension offer an installation helper that downloads
and runs the dotenc install script:

```bash
curl -fsSL https://dotenc.org/install.sh | sh
```

This is a standard pattern used by many developer tools (Homebrew, Rust, Node.js version managers, etc.). Security properties:

- **HTTPS only** — the connection is encrypted and the server's identity is verified by TLS certificate
- **User-initiated** — the script runs only when you explicitly trigger the install action; nothing runs automatically
- **Domain controlled by the project** — `dotenc.org` is under project ownership
- **Pinned Linux repository bootstrap** — before configuring APT, RPM, or APK,
  the script downloads an immutable public-key object and verifies its exact
  SHA-256. It then renders signature-enforcing repository configuration locally
  before installing dotenc. For RPM systems, `rpm --import` receives only the
  already verified temporary key; the same bytes are retained for DNF's
  file-backed `gpgkey`. The manual installation guide uses shorter mutable key
  aliases for readability but performs the same exact-byte checksum checks; the
  aliases alone are not trust roots.
- **Safe privilege selection** — native Linux repositories are selected only
  when the process is root, passwordless `sudo` succeeds, or an interactive
  terminal can accept a `sudo` prompt. Noninteractive callers such as the VS
  Code extension fall back to Homebrew or npm rather than hanging on a prompt.
- **Interactive AUR delegation** — the script delegates `dotenc-bin` only to an
  already installed `yay` or `paru` helper with a controlling terminal. It does
  not build an AUR recipe as root or silently confirm the transaction.
- **Downloader redirect containment** — the shared download boundary rejects
  non-HTTPS source URLs before invoking either downloader. `curl` also permits
  only HTTPS transfers, including redirects. The `wget` fallback is used only
  for immutable direct bootstrap objects and refuses redirects entirely.

The embedded hashes protect the first package-manager trust root if
`packages.dotenc.org` alone is compromised. They cannot protect against a
compromise of `dotenc.org` that changes the installer itself; reviewing or
pinning the script before execution remains the stronger bootstrap choice.

If you prefer to audit the script before running it, download it first:

```bash
curl -fsSL https://dotenc.org/install.sh -o install.sh
# review install.sh
sh install.sh
```

`dotenc tools install-agent-skill` is a convenience installer. It invokes the
third-party runner through Bun at the exact `skills@1.5.22` package version and
installs the separately maintained `dotenc/skills` source from a full-commit
GitHub archive URL. Updating either pinned input requires an explicit dotenc
release change.

Alternatively, follow the [installation guide](https://dotenc.org/docs/getting-started/installation/) to install
a native release package, configure APT or RPM manually, or use APK, AUR,
Homebrew, Scoop, npm, the `ghcr.io/dotenc/cli` OCI image, or a standalone
binary. Those paths do not execute the install script.

Standalone binary publication is gated by the exact forward `main` transition,
not by the independently timed npm publication. The workflow validates the
triggering and previous commit identities and ancestry, requires the current
stable CLI version on a version-changing transition to exceed every stable
version found in a bounded first-parent history. An unchanged follow-up commit
may inherit an unpublished version only after the same bounded history and
remote-state checks. Remote release state comes from an authenticated,
cursor-paginated GraphQL inventory with fixed page, response-byte, and total-page
bounds. It cross-checks the declared total against unique release identities;
missing, duplicate, or non-progressing pagination evidence fails closed. The
highest prior distinct stable version itself must already be a published stable
GitHub release; a draft, prerelease, or orphan reservation therefore blocks a
later version from publishing past incomplete state.

Read-only GitHub REST inspections and GraphQL queries retry only transport
failures while establishing the response or reading its body, plus HTTP 408,
500, 502, 503, or 504, on a fixed one-, two-, and four-second schedule. Every
attempt receives a fresh timeout, discarded response bodies are cancelled,
numeric `Retry-After` guidance is honored within a 30-second cumulative wait
ceiling, and exhaustion still fails closed. Exhausted rate limits and malformed
or over-budget retry guidance are not retried. Missing or oversized bodies,
invalid UTF-8 or JSON, GraphQL errors, and schema or pagination failures remain
single-attempt fail-closed evidence.
Tag-object and reference creation are never automatically retried; their
existing exact-object and conflict checks remain the only mutation recovery
path.

Before publisher jobs start, the workflow proves that the triggering revision
is the exact current `main` head and that no newer CLI version has superseded
it. It then creates an annotated `v<version>` tag object whose bounded marker
binds the version, triggering commit, and stable GitHub workflow run ID, and
atomically points the release tag at that object. Production binary runs are
serialized without cancelling queued version bumps. A rerun may reuse only its
own exact reservation; another run cannot reuse or replace it. An unchanged
descendant that finds the valid earlier reservation skips publication and
leaves it to the owning run, while a conflicting run, lightweight tag, or
mismatched marker fails closed for explicit reconciliation. If `main` advances
after reservation, the owning run may finish because the tag has already fixed
the release target.

Immediately before release creation, the binary job requires that authenticated
reservation and proves that no draft, prerelease, or published release already
uses it. The release action receives the triggering commit explicitly and
cannot move the pre-existing annotated tag. Before Homebrew, Scoop, or
native-package publication can continue, the workflow peels and authenticates
the reservation, then verifies that the published stable release contains
exactly the expected base archives with matching sizes and SHA-256 digests.
Existing release assets are never overwritten; partial state remains reserved
and blocks automatic reuse until it is reconciled deliberately.

---

## Linux Package Repository Trust Model

Official signed APT, RPM, and APK repositories are live at
`packages.dotenc.org` for amd64 and arm64. The first signed publication was
`v0.12.1` on 2026-07-20; its protected preflight, clean-install matrix, phased
R2 publication, and public-edge checks all passed. The exact production trust
roots and immutable bootstrap objects are recorded in the
[installation guide](https://dotenc.org/docs/getting-started/installation/#production-trust-roots).

The trust model separates authenticity from delivery:

- APT and RPM use independent OpenPGP v4 RSA trust roots. Each primary key
  remains offline; CI receives only that ecosystem's RSA-4096 signing-subkey
  export with a dummy primary-secret stub. The production RPM export remains
  passphrase-protected at rest.
- APT signs `InRelease`, which authenticates repository indexes and the hashes
  of `.deb` files. The `.deb` files do not carry separate dotenc repository
  signatures.
- RPM signs both package files and `repomd.xml`. A separate RSA-4096 Alpine key
  signs APK packages and `APKINDEX.tar.gz` with RSA/SHA-256.
- New DEB and RPM packages carry only their ecosystem's validated public
  certificate and signature-enforcing update-channel configuration. They do not
  contain private keys or fetch trust material from the network during package
  installation. APT uses the package-managed keyring under
  `/usr/share/keyrings`; DNF uses the package-managed key under
  `/etc/pki/rpm-gpg` with both `gpgcheck=1` and `repo_gpgcheck=1`.
  Their repository files are vendor-managed: upgrades replace them so signing
  key or verification-policy changes cannot be stranded in an alternate config
  file, and uninstall removes them.
- Arch users receive a `dotenc-bin` AUR recipe that pins the SHA-256 of each
  tagged GitHub release archive. AUR stores build metadata rather than a dotenc
  binary repository, so this path uses none of the APT, RPM, or APK signing
  keys. Its separately gated publisher uses a dedicated AUR-only Ed25519 SSH
  identity and may update only the `dotenc-bin` AUR Git repository. CI accepts
  that identity only as an unencrypted base64-encoded environment secret,
  verifies the server's Ed25519 key against the fingerprint published by AUR,
  and uses strict host-key checking. The key is exposed only after an
  unprivileged, digest-pinned Arch build/install validation succeeds. Manual
  validation authenticates with AUR's read-only `help` command, then exits
  without cloning when publication is disabled. Pushes are non-forced and fail
  closed on downgrades or unexpected repository state.
- Package managers verify repository updates against explicitly installed
  dotenc public keys. HTTPS alone is not the repository package-authenticity
  boundary.
- The install script pins the SHA-256 of each exact APT, RPM, and APK bootstrap
  key outside the package host. The manual APT and RPM blocks in the
  [installation guide](https://dotenc.org/docs/getting-started/installation/) apply the same rule. Both paths
  verify downloaded key bytes before privileged repository configuration and
  render signature-enforcing configuration locally. Compromise of
  `packages.dotenc.org` alone therefore cannot substitute a first-install trust
  root without failing that digest check.
- A first package publication normally accepts Linux binaries only from the
  immutable Actions artifact created earlier in the same release run. A narrow,
  environment-protected manual recovery may instead name the exact artifact
  from a completed failed `main` release run when no canonical bundle exists.
  That path binds the source run, repository, revision, annotated reservation
  marker, unchanged package-generation inputs, artifact identity, non-expiry,
  bounded size, and name to the stable release. Immediately before signing it
  revalidates the annotated reservation and exact base-release asset set, then
  requires the artifact checksum manifest and every Linux archive digest to
  match the already published release. Other manual and scheduled invocations
  remain validation- or refresh-only. Later refreshes authenticate the canonical
  six-package bundle through its APT-subkey-signed digest manifest, not through
  the adjacent mutable checksum alone.
- After the signed repositories pass clean direct-package, repository, and
  public-edge verification, the publisher copies the exact DEB and RPM bytes to
  stable architecture-specific GitHub Release asset names. Existing assets must
  match byte-for-byte and are never overwritten; a checksum asset is generated
  from the same staged bytes and round-trip verified. Legacy canonical bundles
  that predate embedded update-channel files are not exposed as these
  installers.
- Versioned packages and content-addressed metadata are immutable. Signed
  mutable repository roots are published last so they never intentionally
  reference objects that have not finished uploading.
- Private signing keys must never be published to the package host, included in
  packages, stored in repository history, or exposed through workflow logs,
  artifacts, or caches.
- APT and RPM signing run in separate ephemeral GPG homes. The durable RPM
  signing-subkey export and its metadata-signing GPG home remain protected by
  `DOTENC_RPM_GPG_PASSPHRASE_FILE`. nFPM `2.47.0` cannot unlock a protected
  subkey beneath the required dummy/offline primary, so the builder first proves
  that passphrase by signing an ephemeral probe with the exact RPM subkey. It
  then creates an isolated mode-`0700` working directory, removes protection
  only from a copy, validates a mode-`0600` export containing the same dummy
  primary and exact signing subkey, and gives only that transient export to the
  nFPM RPM child. nFPM receives no passphrase. The builder scrubs the working
  copy immediately after native package generation and on failure, before
  metadata signing or publication; the workflow exit trap supplies a second
  cleanup boundary. The unprotected copy must never enter logs, artifacts,
  caches, container layers, or publication inputs.
- Alpine signing runs in a network-disabled container whose tools are prepared
  before its read-only key mount is attached; the R2 publication step receives
  no signing secrets.

The first installation of a DEB or RPM downloaded directly from GitHub Releases
trusts GitHub's TLS-protected release delivery. The RPM carries a signature, but
a clean machine does not yet have the public key needed to authenticate it; the
DEB has no independent per-package signature. The adjacent checksum detects
accidental corruption but is delivered through the same trust boundary. Once
installed, the embedded public key and repository configuration authenticate
future APT or DNF updates through the signed repository metadata and, for RPM,
the signed package itself. Clean-image release validation requires the canonical
and package-installed RPM certificate SHA-256 digests to match before exercising
that configuration against the local signed repository. DNF keeps
repository-metadata keys separately from RPM's package-signature database, so it
can require one local confirmation when it first imports the package-provided
certificate for metadata verification. This bootstrap boundary is why the
direct packages must not be described as self-authenticating.

The repository objects are stored in the private-write
`dotenc-packages` Cloudflare R2 bucket and exposed through the
`packages.dotenc.org` custom domain. Cloudflare is responsible for TLS
termination, WAF enforcement, caching, and managed DDoS mitigation on that
public path. Public `r2.dev` access remains disabled to avoid an origin bypass.
Cloudflare and R2 do not replace package signatures and do not protect against a
compromised signing key or authorized publisher.

Mutable repository objects use a 60-second browser TTL and a 300-second shared
edge TTL. Allowed-path `404` and `410` responses expose
`max-age=0, must-revalidate` to clients, so browsers do not reuse misses;
Cloudflare applies a separate 30-second edge TTL that is not advertised through
`s-maxage`. Origin `5xx` responses are not stored.

APT metadata carries a 14-day `Valid-Until` and is refreshed weekly. RPM and
APK metadata have no client-enforced expiry, so a valid older signed repository
can be replayed to freeze those clients. Weekly freshness monitoring, exact URL
purges, and short mutable-object cache lifetimes detect or reduce accidental
staleness but cannot cryptographically prevent that replay. Rotation also
requires ecosystem-specific handling: RPM 4.x cannot be assumed to learn a new
subkey on an already imported primary certificate, and immutable RPM/APK
packages continue to require the public key that originally signed them. The
canonical package manifest is also pinned to the exact APT primary and signing
fingerprints. The current exact-identity refresh path therefore requires a new
package release when an APT, RPM, or APK signing identity changes. Immutable
OpenPGP certificate object names bind both the primary fingerprint and a digest
of the exact certificate, so a renewed certificate never overwrites an older
object with the same trust root.

Publication runs only when the GitHub repository variable
`LINUX_PACKAGES_ENABLED` is exactly `true`; the signing secrets remain scoped to
the protected `linux-packages` environment. `true` is the normal production
state, while `false` blocks future gated jobs. It is not a kill switch for an
in-flight publisher: incident response must also cancel active release,
Linux-package, and AUR runs and revoke credentials when warranted. A manual
dispatch can select a non-publishing validation mode while publication is
stopped: it policy-checks the production keys, signs all package variants and
repository roots, verifies them, and installs from clean local repositories,
while all release-asset, artifact-retention, R2, cache-purge, public-edge, and
AUR publication steps remain skipped. Both OpenPGP passphrase secrets are
mandatory in this production path. Re-enable publication after an incident
only when that validation and the relevant recovery checks in the launch
runbook pass.

---

## OCI Image Trust Model

The `ghcr.io/dotenc/cli` image packages the compiled standalone CLI for Linux
container environments. From CLI 0.15.1, the default image uses Debian 13
Trixie/glibc; an Alpine/musl variant is also available. Both contain the
`dotenc` binary, `ca-certificates`, and `openssh-client`. The Alpine variant also
contains `libstdc++` and `libgcc`, which its Bun-compiled musl binary requires.
Neither variant includes Node.js, Bun, npm, provider CLIs, application runtimes,
private keys, decrypted `.env` files, or provider tokens.

Security properties:

- **Release-built image** — the image is built from `cli/Dockerfile` by the
  release workflow after CLI version bumps or an authorized image-only manual
  dispatch.
- **Distribution updates** — CI and release builds refresh base images and OS
  packages, then enforce the reviewed package floors in
  `scripts/check-image-security.sh`. This targeted gate is not a complete OS
  vulnerability scan; see [OCI image security](https://dotenc.org/docs/ci/containers/#security-maintenance)
  for sources and remaining vendor limitations.
- **Variant separation** — default tags contain the glibc binary; `-alpine`
  tags contain the musl binary. Copy only the variant matching the application
  image's libc.
- **Version pinning** — production CI should pin a specific image tag, and
  higher-assurance deployments should pin the manifest digest, instead of
  relying on the mutable `latest` or `alpine` rolling tags.
- **Release attestations** — published image manifests include BuildKit
  provenance and SBOM attestations as OCI referrers.
- **Non-root default** — the image runs as the unprivileged `dotenc` user by
  default. Use Docker's `--user` option when host-mounted files need the host
  UID/GID.
- **Runner-owned identity** — when `DOTENC_PRIVATE_KEY_BASE64`,
  `DOTENC_PRIVATE_KEY`, `DOTENC_PRIVATE_KEY_PASSPHRASE`, or mounted SSH keys are
  provided to the container, that container is the machine where decryption
  happens. Grant that provider key narrowly.
- **Mount discipline** — mount only the repository paths and optional SSH key
  paths needed for the command. Prefer `DOTENC_PRIVATE_KEY_BASE64` with a
  dedicated provider key over mounting a developer's full `~/.ssh` directory in
  automation.

The CLI image is not an application builder image. Commands wrapped by
`dotenc run` execute inside the same container, so they can only use tools
present in that image or mounted into it. For application builds and runtime
decryption, copy `/usr/local/bin/dotenc` from the matching image variant into
the application's existing image and install the documented runtime packages.
Never pass a bootstrap private key through Docker `ARG` or `ENV`; use runtime
environment injection or BuildKit secret mounts.

---

## GitHub Actions Trust Model

The reusable GitHub Actions exposed as `dotenc/*-action@v1` delegate to the
implementation actions in `actions/`, which are thin wrappers around the dotenc
CLI:

- `actions/setup` installs `@dotenc/cli` through npm. Its default is the exact
  CLI package version shipped with this repository (`0.17.0`). Pin the
  action ref to a commit when workflows also need
  an immutable action implementation.
- `actions/run` writes the requested command to a temporary script and executes
  it through `dotenc run --strict` by default. The CLI strips
  `DOTENC_PRIVATE_KEY_BASE64`, `DOTENC_PRIVATE_KEY`,
  `DOTENC_PRIVATE_KEY_PASSPHRASE`, and `DOTENC_ENV` before launching the child
  command, and the action wrappers also unset the three private-key bootstrap
  variables before running user commands. Decrypted runtime-loader,
  executable-resolution, and GitHub control-file variables are rejected before
  spawn.
- `actions/export` decrypts an environment through `dotenc run`, then writes
  only explicitly allowlisted variable names to `$GITHUB_ENV`. Values are
  registered with GitHub log masking before export.
- `actions/write-file` decrypts one named variable and writes it to a file with
  mode `0600` by default. This is intended for file-shaped credentials such as
  service account JSON.
- `actions/diff` is a bundled Node action that compares encrypted environment
  blobs without checking out the pull request. It accepts only the dedicated
  `DOTENC_PRIVATE_KEY_BASE64` identity (plus the existing optional passphrase),
  does not scan the runner's `~/.ssh`, and keeps decrypted dotenv content inside
  the process. Authenticated decrypted content must be valid UTF-8; malformed
  plaintext is rejected before dotenv parsing or comparison. For content-key
  comparison, it unwraps only the data-key copy for that dedicated recipient;
  it does not decrypt or verify every recipient's encrypted wrapper. Base and
  head data keys are compared in memory with
  `timingSafeEqual` and explicitly zeroed afterward. Neither a data key nor any
  hash, fingerprint, or other derived identifier of a data key is emitted. The
  public-key fingerprints in the access report identify recipients only. The
  report never contains values, value hashes, lengths, prefixes, encrypted data
  keys, or ciphertext. The passphrase-protected OpenSSH fallback gives
  `ssh-keygen` an allowlisted environment, so unrelated workflow secrets are
  not inherited by that child process.

`dotenc tools install-github-diffs` is a creation-only installer for this
privileged diff workflow. It requires an authenticated GitHub CLI session,
explicit repository-relative environment selection (or `--all`), and an
explicit `--allow-fork` acknowledgement before targeting a repository GitHub
reports as a fork. Every selected environment must already be Git-tracked and
clean. The automated installer currently accepts GitHub.com repositories only;
GitHub Enterprise Server action availability depends on administrator-managed
GitHub Connect policy. Non-interactive use additionally requires `--yes`, an
explicit `--environment`/`-e` selection or `--all`, and a full 40-character
`--action-ref`. Before changing state, the installer validates the repository
and remote identity, selected paths, decryptability and action limits, the
absence of the target workflow/public key/secret, and the official diff
action's resolved 40-character commit SHA.

The installer creates a dedicated passwordless Ed25519 identity in memory. It
writes only the public key to the affected `.dotenc/` project directories and
adds that recipient only to the selected encrypted environments. The PKCS#8
private key is never written to a temporary file, copied from `~/.ssh`, placed
in a child-process argument or environment variable, or printed. Its
base64-encoded form is passed only over standard input to a shell-free
`gh secret set` child process and stored in the repository Actions secret
`DOTENC_DIFF_PRIVATE_KEY_BASE64`; the generated workflow maps that secret to
the action's `DOTENC_PRIVATE_KEY_BASE64` environment variable. Mutable key
buffers are zeroed best-effort after upload.

The generated `pull_request_target` workflow has only `contents: read` and
`pull-requests: write`, performs no checkout, install, build, or arbitrary
command step, enables `fail-on-error`, and invokes the verified implementation
directly at its full immutable commit SHA.

The installer refuses to overwrite an existing diff key, workflow, or secret;
rotation and repair require a separate deliberate operation. It snapshots and
rolls back only installer-touched local files if a failure occurs before the
secret upload. The upload is last. If an interrupted GitHub response makes the
remote result ambiguous, the installer preserves the matching local state and
exits with repair instructions instead of guessing or deleting a possibly
successful secret. It never stages, commits, pushes, or changes branches.

Filesystem hash checks prevent the installer from knowingly replacing or
rolling back a path changed after its snapshot, but they are not an atomic
cross-process filesystem transaction. Do not modify selected environments or
target paths concurrently. The installer also rechecks the fixed Actions secret
immediately before upload, but GitHub's secret-write API is an upsert with no
conditional-create operation. Coordinate repository administrators so nobody
creates or rotates `DOTENC_DIFF_PRIVATE_KEY_BASE64` during that narrow window.

These actions intentionally do not provide a "decrypt everything" mode. Values
exported through `$GITHUB_ENV` remain available to later steps in the same job,
so grant CI keys narrowly and keep allowlists short.

The diff workflow is intentionally different from ordinary CI. It uses
`pull_request_target` so the trusted base-branch workflow can receive the
dedicated dotenc key and a token able to update one pull-request comment. That
event is privileged: the workflow must never check out, install dependencies
from, build, source, or execute pull-request content. The supplied workflow
executes the action implementation at a reviewed full commit SHA and treats the
base and head Git objects as untrusted data. The action resolves the event's
exact commit and tree object IDs, downloads only matching `.env.*.enc` blobs
through the GitHub API, applies bounded schemas and size limits, and escapes all
untrusted Markdown outside code blocks. It neutralizes format controls and
renders variable and recipient names inside dynamically delimited fenced code
blocks. Its token permissions are limited to `contents: read` and
`pull-requests: write`. The hardened example uses the workflow's `GITHUB_TOKEN`
and enables `fail-on-error`, so a missing or unverified report cannot satisfy a
required check while verified semantic changes remain informational.

A verified semantic no-op, including formatting-only edits or same-key
ciphertext and wrapper churn, produces no job summary or pull-request comment.
When comments are enabled, the action removes every stale marker comment it
verifies is its own; cleanup failure fails the check. Conversely, if the
dedicated recipient unwraps different base and head data keys while valid UTF-8
plaintext bytes, the effective environment format version, v3 identity, and recipient
metadata are unchanged, the action retains a compact `Data key rotated` entry
only when every encrypted wrapper blob also changed. A comparison failure or an
unchanged wrapper alongside different keys fails safely. This proves only what
the dedicated recipient unwrapped; it does not prove that every other recipient
wrapper contains that same key.

Grant the diff identity only to environments whose variable-name changes CI is
allowed to disclose. A contributor can trigger this workflow and observe the
redacted variable-name and recipient changes by opening a pull request, so the
dedicated key's grants define that disclosure boundary. See the
[GitHub Actions runbook](https://dotenc.org/docs/ci/github-actions/) for the hardened workflow and
[GitHub's current `pull_request_target`
guidance](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target).

The changed/unchanged result is also an equality signal about a value. Because
recipient public keys are committed, a pull-request author can encrypt a guessed
head value and observe whether it equals the base value. This chosen-plaintext
oracle is inherent in semantic value comparison even though dotenc never emits
the value or reusable value-derived material beyond that classification. Do not
grant the diff key to environments containing guessable values unless that
equality signal is an accepted risk.

For provider pipelines, the dotenc identity belongs to the runner that actually
needs decrypted values. Use the reusable GitHub Actions only when GitHub
Actions runs the command that needs those values; otherwise, follow the
provider-specific runbook for that provider's own runner.

---

## Build Runtime

Development, CI, container builds, and standalone compilation pin Bun 1.4.5.
The root text `bun.lock` records the dependency graph for reproducible installs.
Standalone releases embed the Bun runtime used at compilation; updating the
build pin does not update binaries already installed by users. Those receive
the new runtime only through a newly built dotenc release. npm installations
run on the user-provided Node.js runtime, which must be kept patched separately.

### CLI update checks

The CLI queries public npm version metadata before an interactive `dev` action.
Both stdin and stdout must be terminals. The request carries no project keys or
environment contents. Starting in CLI 0.16.0 the same response provides the
published release’s `dotenc.environmentFormats` list. A newer file header is
used only for a local compatibility diagnostic. It cannot select a registry
URL, install an update, or bypass envelope validation. Attempts, including failures, are cached for 24 hours in
the protected home configuration. Cache writes merge changed fields into a
fresh configuration read so preferences saved during the registry request are
preserved. A persistence failure permits a later retry.
Native Linux package installs use the system package manager for updates.
`DOTENC_SKIP_UPDATE_CHECK` controls the VS Code extension’s independent check.

### npm runtime security notice

On npm installations with home configuration available, interactive `dotenc dev` warns
once per affected OpenSSL version
reported by the running Node.js runtime about the certificate-processing
advisory [CVE-2026-35189](https://openssl-library.org/news/secadv/20260929.txt).
The warning is informational: it does not block commands or the optional update
check. Node's `process.versions.openssl` is used because `openssl version` may
report a different system library. Vendor backports can retain an older
upstream version, so the notice asks users to check their runtime vendor's status.
Bun uses BoringSSL and is excluded from this OpenSSL-specific notice. On Windows,
secure home-configuration persistence is unavailable, so both the automatic update
check and this notice are skipped. If a configuration write fails on other platforms,
the OpenSSL notice is skipped; update checks and command execution still continue.
If reading existing configuration fails, notification bookkeeping does not
write a replacement configuration, preserving existing preferences.

The optional update check makes an HTTPS request to the npm registry; the
advisory describes memory pressure from crafted certificates during TLS
handshakes. This is a potential runtime exposure, not evidence of an attack on
dotenc or a flaw in its encrypted-file format. dotenc's encryption workflow
does not use DTLS, QUIC, CMP, or SM2 signing. npm installation, explicit updates,
provider CLIs, and programs launched through `run`/`dev` also depend on their own
runtimes. Neither a notice nor a dotenc update patches the user's Node or OS.

### Node.js authoring runtime

CI and publication Node steps use the reviewed `.node-version` baseline
(24.24.0). README demo authoring requires Node 24.24.0 or a newer 24.x patch
and a compatible native PTY. This replaces the obsolete Node 16 authoring
requirement. npm users supply and patch their own Node.js runtime; this build
pin does not upgrade that runtime or the Node runtime hosted by GitHub Actions.
The [November 2026 Node security release](https://nodejs.org/en/blog/vulnerability/november-2026-security-releases)
fixes server-side HTTP/2, HTTPS, TLS and proxy-error issues. dotenc does not
start an HTTP/TLS server; no direct server exploit path was found in the CLI.
The [December 2026 Node security releases](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases) fix HTTP/2, TLS, HTTPS, public-key parsing, proxy-error redaction and bundled dependencies. The CLI does not start an HTTP/TLS server or use TLS client certificates. A crafted public PEM can hang older Node runtimes during native parsing; `key add` therefore rejects encrypted public PEM headers and NUL bytes before invoking that parser. npm installations require Node.js 22 or newer, with a runtime check before the CLI loads. This major-version minimum is a support boundary, not a claim that older 22.x, 24.x, or 26.x patches are secure. Use at least 22.24.0, 24.24.0, or 26.15.0 respectively to receive the December fixes. This repository pin does not patch older Node installations used for npm.

## Known Limitations

- **dotenc does not prompt for passphrases.** To use passphrase-protected SSH keys, provide `DOTENC_PRIVATE_KEY_PASSPHRASE` in the environment. In interactive key selection flows (`dotenc init`, interactive `dotenc key add`), dotenc can also create an optional passwordless copy (for example `id_ed25519_passwordless`) after explicit user confirmation.
- **No HSM, SSH-agent, or non-exportable hardware key support.** dotenc must be
  able to access exportable private key material from files in `~/.ssh/`, the
  recommended `DOTENC_PRIVATE_KEY_BASE64` environment variable, the legacy
  `DOTENC_PRIVATE_KEY` environment variable, or an installed 1Password CLI.
  The 1Password connector uses `op read`, so the selected private key enters the
  dotenc process memory instead of remaining behind SSH-agent signing
  operations. Explicit key selection flags such as `--private-key` and
  `--from-private-key` accept local key names, unambiguous 1Password item titles,
  or qualified `1password:<account>:<vault>:<item>` selectors.
- **Revocation is not retroactive.** See [Access Control Model](#access-control-model).
- **Envelope authenticity follows Git trust.** AES-GCM detects modification of
  a ciphertext under its data key, but dotenc does not independently sign
  complete envelopes or prevent a trusted repository writer from replacing or
  rolling back valid repository state.
- **No centralized policy engine.** Access control is enforced per-environment and per-repository, not across an organization.

---

## Development and publishing dependencies

The README demo renderer has a separate lockfile and stays outside the CLI
runtime package. Audit the repository root and `scripts/readme-demos/`
separately with `bun audit --json`. Review transitive overrides when upstream
ships fixes. Demo tooling pins `follow-redirects` 1.16.2 to strip sensitive
headers on redirects to unrelated hosts or less secure protocols, including
array-form headers, custom sensitive-header names and cross-realm arrays.
The library retains these headers on redirects to related subdomains, which
callers must trust. Electron's embedded browser runtime also requires separate
upstream release review beyond npm advisories.

Audit the [standalone extension](https://github.com/dotenc/vscode-extension)
at its own lockfile root. Its CI covers the extension tooling and package build.

### CI dependency verification

Pull requests audit the root workspaces and README demo tools, including
development dependencies. A failed audit blocks its CI check. Advisory results
reflect the registry data at the time of the check. CI and publication installs
explicitly freeze their lockfiles. CI and npm publication checks default
to read-only repository access; the publishing job retains its required OIDC permission.

## Vulnerability Reporting

If you discover a security vulnerability in dotenc, please report it responsibly.

**Do not open a public GitHub issue for security vulnerabilities.**

Instead, report via [GitHub Security Advisories](https://github.com/dotenc/dotenc/security/advisories/new). You will receive a response as soon as possible. Please include:

- A description of the vulnerability and its potential impact
- Steps to reproduce or a proof-of-concept
- Any relevant environment details (OS, dotenc version, key type)
