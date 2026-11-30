import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { readLegacyPublicKeyAlias } from "../helpers/discoverPersonalProfiles"

test("reads a regular public-key alias without following links", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "dotenc-legacy-read-"))
	try {
		const directory = path.join(root, ".dotenc")
		await fs.mkdir(directory)
		const regular = path.join(directory, "alice.pub")
		const linked = path.join(directory, "linked.pub")
		await fs.writeFile(regular, "SYNTHETIC_PUBLIC_KEY\n")
		await fs.symlink(regular, linked)

		expect(await readLegacyPublicKeyAlias(regular)).toBe(
			"SYNTHETIC_PUBLIC_KEY\n",
		)
		await expect(readLegacyPublicKeyAlias(linked)).rejects.toThrow(
			"bounded regular file",
		)
	} finally {
		await fs.rm(root, { recursive: true, force: true })
	}
})

test("rejects an oversized public-key alias before parsing", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "dotenc-legacy-large-"))
	try {
		const directory = path.join(root, ".dotenc")
		await fs.mkdir(directory)
		const filePath = path.join(directory, "alice.pub")
		await fs.writeFile(filePath, Buffer.alloc(64 * 1024 + 1, 0x41))
		await expect(readLegacyPublicKeyAlias(filePath)).rejects.toThrow(
			"bounded regular file",
		)
	} finally {
		await fs.rm(root, { recursive: true, force: true })
	}
})

test("rejects a symlinked .dotenc directory", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "dotenc-legacy-dir-"))
	try {
		const target = path.join(root, "target")
		await fs.mkdir(target)
		await fs.writeFile(path.join(target, "alice.pub"), "SYNTHETIC\n")
		await fs.symlink(target, path.join(root, ".dotenc"))
		await expect(
			readLegacyPublicKeyAlias(path.join(root, ".dotenc", "alice.pub")),
		).rejects.toThrow("bounded regular file")
	} finally {
		await fs.rm(root, { recursive: true, force: true })
	}
})
