import { describe, expect, test } from "bun:test"
import { execFileSync, spawnSync } from "node:child_process"
import type crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { getKeyFingerprint } from "../helpers/getKeyFingerprint"
import { parseOpenSSHPrivateKey } from "../helpers/parseOpenSSHKey"
import { parseOpenSSHPublicKey } from "../helpers/parseOpenSSHPublicKey"

function generateKey(type: "ed25519" | "rsa", rsaBits = 2048) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dotenc-public-key-"))
	const privateKeyPath = path.join(directory, "key")
	const args = ["-t", type, "-f", privateKeyPath, "-N", "", "-q"]
	if (type === "rsa") args.push("-b", String(rsaBits))
	execFileSync("ssh-keygen", args)

	return {
		directory,
		privateKey: fs.readFileSync(privateKeyPath, "utf8"),
		publicKey: fs.readFileSync(`${privateKeyPath}.pub`, "utf8"),
	}
}

describe("parseOpenSSHPublicKey", () => {
	test.each([
		"ed25519",
		"rsa",
	] as const)("parses an OpenSSH %s public key and preserves its fingerprint", (type) => {
		const fixture = generateKey(type)
		try {
			const parsed = parseOpenSSHPublicKey(fixture.publicKey)
			expect(parsed).not.toBeNull()
			expect(parsed?.asymmetricKeyType).toBe(type)

			const privateKey = parseOpenSSHPrivateKey(fixture.privateKey)
			expect(privateKey).not.toBeNull()
			expect(getKeyFingerprint(parsed as crypto.KeyObject)).toBe(
				getKeyFingerprint(privateKey as crypto.KeyObject),
			)
		} finally {
			fs.rmSync(fixture.directory, { recursive: true, force: true })
		}
	})

	test.each([
		"ed25519",
		"rsa",
	] as const)("key add imports a real %s .pub without the private key", (type) => {
		const fixture = generateKey(type)
		try {
			const keyPath = path.join(fixture.directory, "key")
			const privateKey = parseOpenSSHPrivateKey(fixture.privateKey)
			expect(privateKey).not.toBeNull()
			const fingerprint = getKeyFingerprint(privateKey as crypto.KeyObject)
			fs.unlinkSync(keyPath)
			for (const [name, flag, input] of [
				["file", "--from-file", `${keyPath}.pub`],
				["ssh", "--from-ssh", `${keyPath}.pub`],
				[
					"line",
					"--from-string",
					`${fixture.publicKey.trimEnd()} BEGIN ENCRYPTED PRIVATE KEY`,
				],
			] as const) {
				const imported = spawnSync(
					process.execPath,
					[
						path.resolve(import.meta.dir, "../cli.ts"),
						"key",
						"add",
						name,
						flag,
						input,
					],
					{
						cwd: fixture.directory,
						env: { PATH: process.env.PATH, HOME: fixture.directory, CI: "1" },
					},
				)
				expect(imported.status).toBe(0)
				const pem = fs.readFileSync(
					path.join(fixture.directory, ".dotenc", `${name}.pub`),
					"utf8",
				)
				expect(pem.startsWith("-----BEGIN PUBLIC KEY-----")).toBe(true)
				expect(getKeyFingerprint(pem)).toBe(fingerprint)
			}
		} finally {
			fs.rmSync(fixture.directory, { recursive: true, force: true })
		}
	})

	test("key add rejects weak RSA and malformed OpenSSH input without writing an alias", () => {
		const fixture = generateKey("rsa", 1024)
		try {
			for (const key of [fixture.publicKey, "ssh-ed25519 invalid"]) {
				const result = spawnSync(
					process.execPath,
					[
						path.resolve(import.meta.dir, "../cli.ts"),
						"key",
						"add",
						"alice",
						"--from-string",
						key,
					],
					{
						cwd: fixture.directory,
						env: { PATH: process.env.PATH, HOME: fixture.directory, CI: "1" },
					},
				)
				expect(result.status).toBe(1)
				expect(
					fs.existsSync(path.join(fixture.directory, ".dotenc/alice.pub")),
				).toBe(false)
			}
		} finally {
			fs.rmSync(fixture.directory, { recursive: true, force: true })
		}
	})

	test("rejects invalid RSA public numbers and oversized SSH mpints", () => {
		function sshField(bytes: Buffer) {
			const size = Buffer.alloc(4)
			size.writeUInt32BE(bytes.length)
			return Buffer.concat([size, bytes])
		}
		for (const [e, n] of [
			[Buffer.from([1]), Buffer.from([15])],
			[Buffer.from([4]), Buffer.from([15])],
			[Buffer.from([3]), Buffer.from([16])],
			[Buffer.from([17]), Buffer.from([15])],
			[Buffer.from([0, 3]), Buffer.from([15])],
			[Buffer.from([3]), Buffer.from([0xff])],
			[Buffer.from([3]), Buffer.alloc(2049, 1)],
		]) {
			const wire = Buffer.concat([
				sshField(Buffer.from("ssh-rsa")),
				sshField(e),
				sshField(n),
			])
			expect(
				parseOpenSSHPublicKey(`ssh-rsa ${wire.toString("base64")}`),
			).toBeNull()
		}
	})

	test("rejects malformed, mismatched, multiline, and unsupported keys", () => {
		const fixture = generateKey("ed25519")
		try {
			const [, base64] = fixture.publicKey.trim().split(/\s+/)
			expect(parseOpenSSHPublicKey("not-a-key")).toBeNull()
			expect(parseOpenSSHPublicKey(`ssh-rsa ${base64}`)).toBeNull()
			expect(
				parseOpenSSHPublicKey(`${fixture.publicKey.trim()}\nssh-ed25519 AAAA`),
			).toBeNull()
			expect(parseOpenSSHPublicKey(`ecdsa-sha2-nistp256 ${base64}`)).toBeNull()
			expect(
				parseOpenSSHPublicKey(`no-pty ${fixture.publicKey.trim()}`),
			).toBeNull()

			const blob = Buffer.from(base64 as string, "base64")
			const padded = Buffer.concat([blob, Buffer.alloc(4)]).toString("base64")
			expect(parseOpenSSHPublicKey(`ssh-ed25519 ${padded}`)).toBeNull()

			const truncated = blob.subarray(0, -1).toString("base64")
			expect(parseOpenSSHPublicKey(`ssh-ed25519 ${truncated}`)).toBeNull()
			expect(parseOpenSSHPublicKey("ssh-ed25519 AAAA")).toBeNull()
		} finally {
			fs.rmSync(fixture.directory, { recursive: true, force: true })
		}
	})
})
