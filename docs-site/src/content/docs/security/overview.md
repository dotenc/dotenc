---
title: "Security model"
description: "Security model with dotenc, the Git-native encrypted environment CLI."
---

## Security Model

- Each environment has its own randomly generated 256-bit data key.
- Data keys are encrypted per-user using their SSH public key.
- dotenc uses AES-256-GCM for authenticated encryption.
- Your repository alone is not enough to decrypt secrets.
- Revoke a recipient and re-encrypt the affected environments to protect the current files. The former recipient can still decrypt older ciphertext addressed to their key in Git history or existing clones. Rotate the underlying credentials with their issuers to invalidate values they could already read. See [offboarding](/docs/guides/offboarding/).

AES-GCM detects changes to a ciphertext under its data key; it does not prove
who authored a complete replacement envelope. Repository writers are trusted,
with Git permissions, review, and history providing the authorship layer.

For a detailed breakdown of the cryptographic design, key material handling, threat model, and vulnerability reporting, see [the security specification](/docs/security/model/).
