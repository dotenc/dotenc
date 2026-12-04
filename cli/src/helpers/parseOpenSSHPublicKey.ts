import crypto from "node:crypto"

type ReadResult<T> = { value: T; nextOffset: number } | null

function readBytes(buffer: Buffer, offset: number): ReadResult<Buffer> {
	if (offset + 4 > buffer.length) return null
	const length = buffer.readUInt32BE(offset)
	const start = offset + 4
	const end = start + length
	if (end > buffer.length) return null
	return { value: buffer.subarray(start, end), nextOffset: end }
}

function readString(buffer: Buffer, offset: number): ReadResult<string> {
	const bytes = readBytes(buffer, offset)
	if (!bytes) return null
	return {
		value: bytes.value.toString("latin1"),
		nextOffset: bytes.nextOffset,
	}
}

// SSH positive mpints may need one sign byte. OpenSSH caps their magnitude at 16384 bits.
function positiveMpint(bytes: Buffer): Buffer | null {
	if (bytes.length === 0 || bytes[0] >= 0x80) return null
	const magnitude = bytes[0] === 0 ? bytes.subarray(1) : bytes
	if (magnitude.length === 0 || magnitude.length > 16384 / 8) return null
	if (bytes[0] === 0 && magnitude[0] < 0x80) return null
	return magnitude
}

function parseEd25519(buffer: Buffer, offset: number): crypto.KeyObject | null {
	const rawPublicKey = readBytes(buffer, offset)
	if (!rawPublicKey || rawPublicKey.value.length !== 32) return null
	if (rawPublicKey.nextOffset !== buffer.length) return null

	// RFC 8410 SubjectPublicKeyInfo prefix for an Ed25519 32-byte public key.
	const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex")
	const der = Buffer.concat([spkiPrefix, rawPublicKey.value])

	try {
		return crypto.createPublicKey({ key: der, format: "der", type: "spki" })
	} catch {
		return null
	} finally {
		der.fill(0)
	}
}

function parseRsa(buffer: Buffer, offset: number): crypto.KeyObject | null {
	const exponent = readBytes(buffer, offset)
	if (!exponent) return null
	const modulus = readBytes(buffer, exponent.nextOffset)
	if (!modulus || modulus.nextOffset !== buffer.length) return null

	const e = positiveMpint(exponent.value)
	const n = positiveMpint(modulus.value)
	if (!e || !n || !(e[e.length - 1] & 1) || !(n[n.length - 1] & 1)) return null
	if ((e.length === 1 && e[0] < 3) || e.length > n.length) return null
	if (e.length === n.length && e.compare(n) >= 0) return null

	try {
		return crypto.createPublicKey({
			key: {
				kty: "RSA",
				e: e.toString("base64url"),
				n: n.toString("base64url"),
			},
			format: "jwk",
		})
	} catch {
		return null
	}
}

/** Reject authorized_keys options before the key type. */
export function parseOpenSSHPublicKey(
	content: string,
): crypto.KeyObject | null {
	const trimmed = content.trim()
	if (!trimmed || trimmed.includes("\n") || trimmed.includes("\r")) return null

	const [declaredType, base64] = trimmed.split(/\s+/, 3)
	if (
		(declaredType !== "ssh-ed25519" && declaredType !== "ssh-rsa") ||
		!base64 ||
		!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
	) {
		return null
	}

	const buffer = Buffer.from(base64, "base64")
	try {
		const embeddedType = readString(buffer, 0)
		if (!embeddedType || embeddedType.value !== declaredType) return null

		if (declaredType === "ssh-ed25519") {
			return parseEd25519(buffer, embeddedType.nextOffset)
		}

		return parseRsa(buffer, embeddedType.nextOffset)
	} finally {
		buffer.fill(0)
	}
}
