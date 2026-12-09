---
title: "Installation"
description: "Installation for dotenc."
---

## Recommended

On macOS, Linux, or Windows using Git Bash / MSYS2:

```sh
curl -fsSL https://dotenc.org/install.sh | sh
```

On macOS and Linux, the installer chooses an available package manager, preferring
the native manager on Linux and falling back to Homebrew or npm when administrator
access is unavailable.

On Windows, run the script in Git Bash or MSYS2. It uses an existing Scoop
installation, or falls back to npm if Scoop is unavailable. For PowerShell,
use the direct [Scoop](#scoop) or [npm](#npm) commands below.

To review it before running:

```sh
curl -fsSL https://dotenc.org/install.sh -o dotenc-install.sh
less dotenc-install.sh
sh dotenc-install.sh
rm dotenc-install.sh
```

## Debian, Ubuntu, Fedora, and RHEL

Download the package for your system:

| System | x86-64 | ARM64 |
| --- | --- | --- |
| Debian or Ubuntu | [`.deb` (amd64)](https://github.com/dotenc/dotenc/releases/latest/download/dotenc-amd64.deb) | [`.deb` (arm64)](https://github.com/dotenc/dotenc/releases/latest/download/dotenc-arm64.deb) |
| Fedora or RHEL | [`.rpm` (x86_64)](https://github.com/dotenc/dotenc/releases/latest/download/dotenc-x86_64.rpm) | [`.rpm` (aarch64)](https://github.com/dotenc/dotenc/releases/latest/download/dotenc-aarch64.rpm) |

Then install the downloaded file:

```sh
# Debian or Ubuntu
sudo apt install ./dotenc-amd64.deb

# Fedora or RHEL
sudo dnf install ./dotenc-x86_64.rpm
```

Use the ARM64 filename from the table on ARM64 systems. The package also
installs dotenc's public signing key and repository configuration, so future
updates arrive through APT or DNF. DNF may ask once to confirm the embedded key
when it first refreshes signed repository metadata.

The first local package install trusts the GitHub Release download. Subsequent
updates are authenticated by the signed dotenc repository. See the
[Linux package trust model](/docs/security/model/#linux-package-repository-trust-model)
for the exact boundary.

## Other installation methods

### Alpine Linux

The [recommended installer](#recommended) configures the signed APK repository
and installs dotenc.

### Arch Linux

```sh
yay -S dotenc-bin
# or
paru -S dotenc-bin
```

### Homebrew

```sh
brew install ivanfilhoz/dotenc/dotenc
```

### Scoop

```powershell
scoop bucket add dotenc https://github.com/ivanfilhoz/scoop-dotenc
scoop install dotenc
```

### npm

```sh
npm install -g @dotenc/cli
```

The npm CLI requires Node.js 22 or newer. To include the December 2026
security fixes, use at least Node.js 22.24.0, 24.24.0, or 26.15.0 in the
respective release line. Standalone binaries and OCI images include their own
runtime.

### Docker or another OCI runtime

```sh
docker run --rm ghcr.io/dotenc/cli:latest --version
```

See the [OCI image guide](/docs/ci/containers/) for version pinning, Alpine images, and
multi-stage examples.

### Standalone binary

Download the archive for your platform and `SHA256SUMS` from
[GitHub Releases](https://github.com/dotenc/dotenc/releases), verify the
checksum, and place the `dotenc` binary on your `PATH`.

<details>
<summary>Manual APT and RPM repository setup</summary>

The downloadable packages and recommended installer already perform this
setup. These commands are for systems where you want to configure the
repository yourself.

### APT

```sh
(
set -e

key_file="$(mktemp)"
curl -fsSL https://packages.dotenc.org/keys/linux/apt -o "$key_file"
echo "108333389e16fc3dbdb09938308639951ea6df5fb8f482eba562cafbc353c58f  $key_file" \
  | sha256sum --check
sudo install -d -m 0755 /etc/apt/keyrings
sudo install -m 0644 "$key_file" /etc/apt/keyrings/dotenc.asc
rm -f "$key_file"

sudo tee /etc/apt/sources.list.d/dotenc.sources >/dev/null <<'EOF'
Types: deb
URIs: https://packages.dotenc.org/apt
Suites: stable
Components: main
Signed-By: /etc/apt/keyrings/dotenc.asc
EOF

sudo apt update
sudo apt install dotenc
)
```

### RPM

```sh
(
set -e

key_file="$(mktemp)"
curl -fsSL https://packages.dotenc.org/keys/linux/rpm -o "$key_file"
echo "2600233af0c9acab0f047d2f0c1fbda5d5970187a41a67eecdd85240b983309b  $key_file" \
  | sha256sum --check
sudo install -d -m 0755 /etc/pki/rpm-gpg
sudo install -m 0644 "$key_file" /etc/pki/rpm-gpg/dotenc.asc
sudo rpm --import "$key_file"
rm -f "$key_file"

sudo tee /etc/yum.repos.d/dotenc.repo >/dev/null <<'EOF'
[dotenc]
name=dotenc
baseurl=https://packages.dotenc.org/rpm/$basearch
enabled=1
gpgcheck=1
repo_gpgcheck=1
gpgkey=file:///etc/pki/rpm-gpg/dotenc.asc
sslverify=1
EOF

sudo dnf install dotenc
)
```

Use `yum` instead of `dnf` where required. DNF may import the same certificate
again for repository-metadata verification because that key store is separate
from RPM's package-signature key store.

</details>

## Production trust roots

Use these public keys to verify the signed Linux repositories. Each link points
to the exact key file for that fingerprint.

| Ecosystem | Primary / root identity | Online signing identity | Validity and immutable bootstrap object |
| --- | --- | --- | --- |
| APT | `7BEF ECEE A592 1A0C 3C43 1CFA A1A9 6403 3C1E 2A5B` | `82B6 1F62 F49F 282F DA49 B3B2 7D09 9ED2 C8D8 D848` | 2026-07-20 through 2028-07-19; [exact certificate](https://packages.dotenc.org/keys/dotenc-apt-7BEFECEEA5921A0C3C431CFAA1A964033C1E2A5B-108333389e16fc3dbdb09938308639951ea6df5fb8f482eba562cafbc353c58f.asc) |
| RPM | `C1FF EF75 0095 80AB 4A9E DDE8 7486 A84C 0C27 D6A2` | `2259 4CF5 8985 9987 FEDF E3EF 4905 AD34 F67B E8A7` | 2026-07-20 through 2028-07-19; [exact certificate](https://packages.dotenc.org/keys/dotenc-rpm-C1FFEF75009580AB4A9EDDE87486A84C0C27D6A2-2600233af0c9acab0f047d2f0c1fbda5d5970187a41a67eecdd85240b983309b.asc) |
| APK | RSA-4096 SPKI SHA-256 `600d1cdeb051ccba069f4c444aa76d9094caf23b3aea0a29f1a84e2bf3204128` | Same RSA identity | No embedded expiry; [exact public key](https://packages.dotenc.org/keys/dotenc-600d1cdeb051ccba069f4c444aa76d9094caf23b3aea0a29f1a84e2bf3204128.rsa.pub), PEM SHA-256 `6b8e09be9c96801f9434f8b8e7c622cedcf6c343eb50483509dcd18a3b5b4b50` |

## Verify

```sh
dotenc --version
```

When you’re ready to initialize a project, follow the [quick start](/docs/getting-started/quickstart/).
