import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { generateEd25519Key, runCli } from "../helpers/cli"

const TIMEOUT = 30_000

describe("hierarchical env operations", () => {
	let aliceHome: string
	let workspace: string
	let subdir: string

	function runFrom(dir: string, args: string[]) {
		const result = runCli(aliceHome, dir, args)
		expect(result.exitCode, result.stderr).toBe(0)
		return result.stdout.trim()
	}

	beforeAll(() => {
		aliceHome = mkdtempSync(path.join(os.tmpdir(), "e2e-26-alice-"))
		workspace = mkdtempSync(path.join(os.tmpdir(), "e2e-26-workspace-"))
		subdir = path.join(workspace, "packages", "web")
		mkdirSync(subdir, { recursive: true })
		generateEd25519Key(aliceHome)
	})

	afterAll(() => {
		rmSync(aliceHome, { recursive: true, force: true })
		rmSync(workspace, { recursive: true, force: true })
	})

	test("initialize the workspace and register both public keys at the root", () => {
		runFrom(workspace, ["init", "--name", "alice"])
		generateEd25519Key(aliceHome, { fileName: "id_carol" })
		const carolKey = path.join(aliceHome, ".ssh", "id_carol")
		runFrom(workspace, ["key", "add", "carol", "--from-ssh", carolKey])
	}, TIMEOUT)

	test("env create from workspace root creates at project root", () => {
		const result = runCli(aliceHome, workspace, [
			"env",
			"create",
			"staging",
			"alice",
		])
		expect(result.exitCode).toBe(0)
		expect(existsSync(path.join(workspace, ".env.staging.enc"))).toBe(true)
		expect(existsSync(path.join(subdir, ".env.staging.enc"))).toBe(false)
	}, TIMEOUT)

	test("env create from subdir creates in subdir", () => {
		const result = runCli(aliceHome, subdir, [
			"env",
			"create",
			"staging",
			"alice",
		])
		expect(result.exitCode).toBe(0)
		expect(existsSync(path.join(subdir, ".env.staging.enc"))).toBe(true)
	}, TIMEOUT)

	test("env list from subdir shows only local environments", () => {
		const result = runCli(aliceHome, subdir, ["env", "list"])
		expect(result.exitCode).toBe(0)
		expect(result.stdout).toContain("staging")
		// Local-only output: no path labels
		expect(result.stdout).not.toContain("(")
	}, TIMEOUT)

	test("env list --all from subdir shows environments at all ancestor levels", () => {
		const result = runCli(aliceHome, subdir, ["env", "list", "--all"])
		expect(result.exitCode).toBe(0)
		expect(result.stdout).toContain("staging")
		// Multi-level output includes path labels
		expect(result.stdout).toContain("(")
	}, TIMEOUT)

	test("env rotate --all --yes recursively rotates root and subdir env files", () => {
		const rootCiphertextBefore = readFileSync(
			path.join(workspace, ".env.staging.enc"),
			"utf-8",
		)
		const subdirCiphertextBefore = readFileSync(
			path.join(subdir, ".env.staging.enc"),
			"utf-8",
		)

		const result = runCli(aliceHome, workspace, [
			"env",
			"rotate",
			"--all",
			"--yes",
		])
		expect(result.exitCode).toBe(0)

		const rootCiphertextAfter = readFileSync(
			path.join(workspace, ".env.staging.enc"),
			"utf-8",
		)
		const subdirCiphertextAfter = readFileSync(
			path.join(subdir, ".env.staging.enc"),
			"utf-8",
		)

		// Both files should have been re-encrypted (ciphertext changes)
		expect(rootCiphertextAfter).not.toBe(rootCiphertextBefore)
		expect(subdirCiphertextAfter).not.toBe(subdirCiphertextBefore)
	}, TIMEOUT)

	test("auth grant and revoke from a subdirectory change only its environment", () => {
		const rootFile = path.join(workspace, ".env.staging.enc")
		const rootBefore = readFileSync(rootFile)
		runFrom(subdir, ["auth", "grant", "staging", "carol"])
		expect(runFrom(subdir, ["auth", "list", "staging"]).split(/\s+/)).toContain("carol")
		expect(readFileSync(rootFile)).toEqual(rootBefore)

		runFrom(subdir, ["auth", "revoke", "staging", "carol"])
		expect(runFrom(subdir, ["auth", "list", "staging"])).toBe("alice")
		expect(readFileSync(rootFile)).toEqual(rootBefore)
	}, TIMEOUT)

	test("auth purge from a subdirectory revokes access across the project", () => {
		for (const dir of [workspace, subdir]) {
			runFrom(dir, ["auth", "grant", "staging", "carol"])
		}

		runFrom(subdir, ["auth", "purge", "carol", "--yes"])
		expect(existsSync(path.join(workspace, ".dotenc", "carol.pub"))).toBe(false)
		for (const dir of [workspace, subdir]) {
			expect(runFrom(dir, ["auth", "list", "staging"])).toBe("alice")
		}
	}, TIMEOUT)
})
