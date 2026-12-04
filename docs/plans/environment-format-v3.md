# Environment format v3

Environment format v3 requires dotenc CLI 0.16.0 or later. Upgrade every
reader before committing the first v3 file.

Renaming a v3 environment is an ordinary filesystem operation. Run
`mv .env.staging.enc .env.preview.enc` or the equivalent `git mv`, then use
`dotenc run -e preview node app.js`. The file stays byte-for-byte identical. The move
requires neither a private key nor a metadata update. Callers that select
the old name still need to update their configuration.

V2 authenticates the logical name supplied by the caller. A move to a
different name fails authentication. For a legacy file, `dotenc env rename`
authenticates the source and writes a v3 destination while
preserving its wrapped data key and recipient entries. [Current security model](../../SECURITY.md)

## What the ID authenticates

Give each independently created encrypted file a public, stable `id`.
Keep it in the envelope header so every reader can construct the same AES-GCM
additional authenticated data (AAD) after a move.

| Envelope version | AAD bytes for content encryption and decryption |
| --- | --- |
| Absent or 1 | No AAD |
| 2 | UTF-8 bytes of the logical environment name |
| 3 | ASCII `dotenc:env:v3`, one zero byte, then the 36 ASCII bytes of the lowercase, hyphenated UUIDv4 `id` |

The zero byte keeps v3 AAD distinct from every valid v2 name, including one
that looks like an ID. Require exactly one `id` in v3, reject it in older
formats, and reject unknown versions. Dispatch by the validated version. An
authentication failure ends the read. Keep the existing ciphertext layout,
fresh IV generation, recipient wrapping, and strict envelope checks.

Changing only the ID invalidates the authentication tag. Moving the entire
envelope carries its authenticated ID with it. For example, if staging is
accidentally placed at the production path and the deployment key can open
both, a name-only production invocation will load staging. V2 catches this
cross-name mistake. With v3, Git permissions and review govern which valid
envelope occupies a given path.
A deployment that needs
to detect a different v3 environment at its path could pin the expected ID in
independently controlled configuration and check it before use. Pinning alone
would establish neither authorship nor freshness.

## Choosing the ID

Generate one UUIDv4 with Node’s built-in `crypto.randomUUID()` when an
environment first gets an ID. It works offline, encodes no timestamp, and has
122 random bits. Even across a billion independently generated IDs, the chance
of any accidental collision is about 1 in 10¹⁹. Require lowercase hexadecimal,
the standard hyphens, the version 4 digit, and the RFC variant in the header.
Use those exact ASCII bytes as the ID portion of AAD.
[UUID specification](https://www.rfc-editor.org/rfc/rfc9562.html#section-5.4) ·
[Node crypto](https://nodejs.org/api/crypto.html#cryptorandomuuidoptions)

Cuid2 produces a shorter ID and mixes a timestamp, counter, and host fingerprint
with randomness. If a random source repeats, differences in those other inputs
can still distinguish two IDs. For dotenc, that benefit is limited to identity
collisions. The ID is public and deliberately reused across edits. Learning it
grants no access, and the choice of generator has no effect on GCM authentication
strength. Dotenc already depends on cryptographic randomness for its data keys
and IVs. Adding a generator solely for this field would introduce another
dependency to audit and distribute. [Cuid2 rationale](https://github.com/paralleldrive/cuid2#why-cuid2)

UUIDv7 and ULID encode a millisecond timestamp, which dotenc has no use for
in this field. Nano ID offers a shorter, case-sensitive encoding and also uses
the platform cryptographic random source.
[UUIDv7 specification](https://www.rfc-editor.org/rfc/rfc9562.html#section-5.7) ·
[ULID specification](https://github.com/ulid/spec#specification) ·
[Nano ID comparison](https://github.com/ai/nanoid#comparison-with-uuid)

## Identity over the life of a file

| Operation | Expected behavior |
| --- | --- |
| Create, including a same-named layer in another directory | Generate a fresh ID for each file. Filename discovery and root-to-local precedence still apply. |
| Edit, encrypt from stdin, rotate, grant, revoke, or purge a recipient | Preserve the ID through content, recipient, and data-key changes. |
| Rename | Move the v3 file without opening it. A single move affects one layer. |
| Copy, check out a branch, or restore from Git | The bytes carry the same ID. Use `env reidentify` on a copy intended to become an independent environment. |
| Delete and recreate under the same name | Assign a fresh ID. |

## Migration and duplicate repair

- Create new environments as v3. Migrate legacy files on a changed interactive
  edit, a full replacement through stdin (including editor saves), or an explicit
  `env rename`. Reads and unchanged interactive sessions leave files untouched.
- Plain doctor lists eligible legacy files. `dotenc doctor migrate` upgrades
  them in place using their existing filenames and recipient wrappers. It
  honors the effective, local, recursive, and explicit personal-profile scopes.
  Report successes and failures by path so a partial migration can be retried.
- `dev` and `run` emit one stderr warning per invocation when a loaded
  environment contains a legacy layer. Preserve child stdout and exit behavior.
- Preserve `env rename` for scripts and for mixed-version `--all-layers` operations.
  Authenticate each legacy layer under its old rules and preserve its wrappers.
  Already-v3 layers move byte-for-byte, without private keys.
- Detect duplicate IDs in `dotenc doctor`. Two differently named files in the
  same directory can have the same ID after `cp`. So can files in different
  directories. Compare all valid v3 headers in the diagnostic scope and report
  every path in each group. Use `--all` for the entire project.
- Keep the original identity on the file the user selects. From each independent
  copy’s directory, run `dotenc env reidentify -- <name>` to authenticate the
  copy, assign a fresh UUID, and preserve its content and recipients. Rerun
  doctor to verify that every duplicate group is resolved.
- Upgrade all readers, including CI, the diff action, and editor integrations,
  before introducing v3 files to a shared project. Readers predating v3 reject it.
