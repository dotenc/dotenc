import { expect, test } from "bun:test"
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs"
import os from "node:os"
import path from "node:path"
import { createDataKey, encryptData } from "../../src/helpers/crypto"
import { encryptDataKey } from "../../src/helpers/encryptDataKey"
import { getPublicKeys } from "../../src/helpers/getPublicKeys"
import { generateEd25519Key, runCli } from "../helpers/cli"

test("dev and run warn until doctor migrates the selected legacy layers", async () => {
	const temp = mkdtempSync(path.join(os.tmpdir(), "dotenc-format-"))
	try {
		const home = path.join(temp, "home")
		const root = path.join(temp, "repo")
		const nested = path.join(root, "app")
		const sibling = path.join(root, "other")
		mkdirSync(nested, { recursive: true })
		mkdirSync(sibling)
		generateEd25519Key(home)
		expect(runCli(home, root, ["init", "--name", "alice"]).exitCode).toBe(0)
		expect(
			runCli(home, nested, ["env", "create", "development", "alice"]).exitCode,
		).toBe(0)
		const [key] = await getPublicKeys(path.join(root, ".dotenc"))
		const writeLegacy = async (dir: string, name: string, version?: 1 | 2) => {
			const file = path.join(dir, `.env.${name}.enc`)
			const dataKey = createDataKey()
			try {
				const encryptedContent = await encryptData(
					dataKey,
					"MIGRATION_FIXTURE=sample\r\n",
					version === 2 ? Buffer.from(name) : undefined,
				)
				writeFileSync(
					file,
					JSON.stringify({
						version,
						keys: [
							{
								name: key.name,
								algorithm: key.algorithm,
								fingerprint: key.fingerprint,
								encryptedDataKey: encryptDataKey(key, dataKey).toString(
									"base64",
								),
							},
						],
						encryptedContent: encryptedContent.toString("base64"),
					}),
				)
			} finally {
				dataKey.fill(0)
			}
			return file
		}
		const base = await writeLegacy(root, "development", 2)
		const overlay = await writeLegacy(nested, "personal.alice")
		const separate = await writeLegacy(sibling, "qa", 1)
		const files = [base, overlay, separate]
		const original = files.map((file) => readFileSync(file))
		const readVersion = (file: string) =>
			JSON.parse(readFileSync(file, "utf8")).version
		const child = ["sh", "-c", 'printf "%s" "$MIGRATION_FIXTURE"; exit 7']
		const dev = ["dev", "--strict", "--profile", "alice", "--", ...child]
		const run = [
			"run",
			"--strict",
			"-e",
			"development,personal.alice",
			"--",
			...child,
		]
		for (const args of [dev, run]) {
			const result = runCli(home, nested, args)
			expect(result.exitCode).toBe(7)
			expect(result.stdout).toBe("sample")
			expect(result.stderr.match(/dotenc doctor migrate/g)).toHaveLength(1)
			expect(result.stderr).toContain("development, personal.alice")
		}

		for (const { args, command } of [
			{ args: ["--migrate"], command: "doctor" },
			{ args: ["migrate", "extra"], command: "doctor migrate" },
			{ args: ["--all", "migrate", "--local-only"], command: "doctor migrate" },
			{
				args: ["migrate", "--all", "--profile", "alice"],
				command: "doctor migrate",
			},
		]) {
			const invalid = runCli(home, nested, ["doctor", "--json", ...args])
			expect(invalid.exitCode).toBe(2)
			expect(invalid.stderr).toBe("")
			expect(JSON.parse(invalid.stdout)).toMatchObject({
				command,
				complete: false,
				findings: [{ id: "invocation.invalid" }],
			})
		}
		expect(files.map((file) => readFileSync(file))).toEqual(original)

		const doctor = (...args: string[]) => {
			const result = runCli(home, nested, ["doctor", ...args, "--json"])
			expect(result.exitCode).toBe(0)
			expect(result.stderr).toBe("")
			expect(result.stdout).not.toContain("MIGRATION_FIXTURE")
			const report = JSON.parse(result.stdout)
			expect(report.command).toBe(
				args.includes("migrate") ? "doctor migrate" : "doctor",
			)
			return report
		}
		expect(doctor("--local-only").findings).toContainEqual(
			expect.objectContaining({
				id: "repository.legacy-format",
				paths: ["app/.env.personal.alice.enc"],
			}),
		)
		doctor("--profile", "alice", "migrate")
		expect(files.map(readVersion)).toEqual([2, 3, 1])
		const again = runCli(home, nested, dev)
		expect(again.stderr).toContain("development. Upgrade")
		expect(again.stderr).not.toContain("personal.alice")

		doctor("migrate")
		expect(files.map(readVersion)).toEqual([3, 3, 1])
		for (const args of [dev, run]) {
			const result = runCli(home, nested, args)
			expect(result.exitCode).toBe(7)
			expect(result.stdout).toBe("sample")
			expect(result.stderr).not.toContain("doctor migrate")
		}

		doctor("migrate", "--all")
		expect(files.map(readVersion)).toEqual([3, 3, 3])
		const migrated = files.map((file) => readFileSync(file))
		expect(doctor("migrate", "--all").passed).toContainEqual(
			expect.objectContaining({ id: "repository.format-current" }),
		)
		expect(files.map((file) => readFileSync(file))).toEqual(migrated)
		renameSync(separate, path.join(sibling, ".env.moved.enc"))
		const moved = runCli(home, sibling, ["env", "decrypt", "moved", "--json"])
		expect(moved.exitCode).toBe(0)
		expect(JSON.parse(moved.stdout).content).toBe(
			"MIGRATION_FIXTURE=sample\r\n",
		)
	} finally {
		rmSync(temp, { recursive: true, force: true })
	}
}, 30_000)
