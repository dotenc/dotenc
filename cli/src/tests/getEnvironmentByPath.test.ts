import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs"
import os from "node:os"
import path from "node:path"
import pkg from "../../package.json"
import { UnsupportedEnvironmentFormatError } from "../helpers/environmentCompatibility"
import { getEnvironmentByPath } from "../helpers/getEnvironmentByPath"
import type { Environment } from "../schemas/environment"

describe("getEnvironmentByPath", () => {
	let tmpDir: string

	beforeAll(() => {
		tmpDir = mkdtempSync(path.join(os.tmpdir(), "test-envpath-"))
	})

	afterAll(() => {
		rmSync(tmpDir, { recursive: true, force: true })
	})

	test("parses a valid environment file", async () => {
		const env = {
			keys: [
				{
					name: "alice",
					fingerprint: "abc123",
					encryptedDataKey: "ZW5jcnlwdGVk",
					algorithm: "ed25519",
				},
			],
			encryptedContent: "ZW5jcnlwdGVk",
		}
		const filePath = path.join(tmpDir, ".env.test.enc")
		writeFileSync(filePath, JSON.stringify(env), "utf-8")

		const result = await getEnvironmentByPath(filePath)
		expect(result.keys).toHaveLength(1)
		expect(result.keys[0].name).toBe("alice")
		expect(result.encryptedContent).toBe("ZW5jcnlwdGVk")
	})

	test("throws when file does not exist", async () => {
		const filePath = path.join(tmpDir, "nonexistent.enc")
		await expect(getEnvironmentByPath(filePath)).rejects.toThrow(
			/Environment file not found/,
		)
	})

	test.skipIf(process.platform === "win32")(
		"rejects a symlinked encrypted environment instead of loading its target",
		async () => {
			const outsidePath = path.join(tmpDir, "outside.enc")
			const projectDir = path.join(tmpDir, "project")
			mkdirSync(projectDir)
			const linkPath = path.join(projectDir, ".env.linked.enc")
			writeFileSync(
				outsidePath,
				JSON.stringify({
					keys: [
						{
							name: "alice",
							fingerprint: "abc123",
							encryptedDataKey: "ZW5jcnlwdGVk",
							algorithm: "ed25519",
						},
					],
					encryptedContent: "ZW5jcnlwdGVk",
				}),
			)
			symlinkSync(outsidePath, linkPath)
			await expect(getEnvironmentByPath(linkPath)).rejects.toThrow(
				/symbolic link/,
			)
		},
	)

	test("throws when file contains invalid JSON", async () => {
		const filePath = path.join(tmpDir, "bad.enc")
		writeFileSync(filePath, "not json", "utf-8")

		await expect(getEnvironmentByPath(filePath)).rejects.toThrow(
			/Failed to parse the environment file/,
		)
	})

	test("throws when JSON does not match schema", async () => {
		const filePath = path.join(tmpDir, "bad-schema.enc")
		writeFileSync(filePath, JSON.stringify({ foo: "bar" }), "utf-8")

		await expect(getEnvironmentByPath(filePath)).rejects.toThrow(
			/Failed to parse the environment file/,
		)
	})

	test("rejects duplicate JSON members before JSON.parse can overwrite them", async () => {
		const filePath = path.join(tmpDir, "duplicate.enc")
		writeFileSync(
			filePath,
			'{"keys":[{"name":"alice","fingerprint":"abc123","encryptedDataKey":"ZW5jcnlwdGVk","algorithm":"ed25519"}],"encryptedContent":"ZW5jcnlwdGVk","encryptedContent":"ZW5jcnlwdGVk"}',
			"utf-8",
		)

		await expect(getEnvironmentByPath(filePath)).rejects.toThrow(
			/Failed to parse the environment file/,
		)
	})

	test("accepts the advertised formats and rejects malformed envelopes", async () => {
		const base = {
			keys: [
				{
					name: "alice",
					fingerprint: "abc123",
					encryptedDataKey: "ZW5jcnlwdGVk",
					algorithm: "ed25519" as const,
				},
			],
			encryptedContent: "ZW5jcnlwdGVk",
		}

		const fixtures = {
			1: { ...base, version: 1 },
			2: { ...base, version: 2 },
			3: { ...base, version: 3, id: "10000000-1000-4000-8000-100000000000" },
		} satisfies Record<NonNullable<Environment["version"]>, Environment>
		expect(pkg.dotenc.environmentFormats).toEqual(
			Object.keys(fixtures).map(Number),
		)
		for (const fixture of Object.values(fixtures)) {
			const filePath = path.join(tmpDir, "supported.enc")
			writeFileSync(filePath, JSON.stringify(fixture))
			expect(await getEnvironmentByPath(filePath)).toEqual(fixture)
		}

		for (const [name, value] of [
			["unsafe-integer", { ...base, version: Number.MAX_SAFE_INTEGER + 1 }],
			["fractional-version", { ...base, version: 4.5 }],
			["string-version", { ...base, version: "4" }],
			["missing-id", { ...base, version: 3 }],
			[
				"id-on-legacy",
				{ ...base, version: 2, id: "10000000-1000-4000-8000-100000000000" },
			],
			[
				"wrong-uuid-version",
				{ ...base, version: 3, id: "10000000-1000-7000-8000-100000000000" },
			],
			[
				"wrong-uuid-variant",
				{ ...base, version: 3, id: "10000000-1000-4000-c000-100000000000" },
			],
			[
				"uppercase",
				{ ...base, version: 3, id: "A0000000-1000-4000-8000-100000000000" },
			],
			["extra", { ...base, unexpected: true }],
			["base64", { ...base, encryptedContent: "Zg" }],
		] as const) {
			const filePath = path.join(tmpDir, `${name}.enc`)
			writeFileSync(filePath, JSON.stringify(value), "utf-8")
			await expect(getEnvironmentByPath(filePath)).rejects.toThrow(
				/Failed to parse the environment file/,
			)
		}
	})

	test("distinguishes a future format from malformed JSON", async () => {
		const filePath = path.join(tmpDir, "future-format.enc")
		writeFileSync(filePath, '{"version":4}')
		await expect(getEnvironmentByPath(filePath)).rejects.toBeInstanceOf(
			UnsupportedEnvironmentFormatError,
		)
	})

	test("rejects ambiguous future headers before giving compatibility advice", async () => {
		const filePath = path.join(tmpDir, "future.enc")
		for (const invalid of [
			'{"version":3,"version":4}',
			'{"version":4,}',
			'{"version":4,"other":{"x":1,"x":2}}',
		]) {
			writeFileSync(filePath, invalid)
			await expect(getEnvironmentByPath(filePath)).rejects.toThrow(
				/Failed to parse/,
			)
		}
	})

	test("rejects files larger than one MiB before parsing", async () => {
		const filePath = path.join(tmpDir, "oversized.enc")
		writeFileSync(filePath, "x".repeat(1024 * 1024 + 1), "utf-8")

		await expect(getEnvironmentByPath(filePath)).rejects.toThrow(
			/Failed to parse the environment file/,
		)
	})
})
