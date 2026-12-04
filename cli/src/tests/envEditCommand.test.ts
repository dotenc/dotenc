import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { spawnSync } from "node:child_process"
import crypto from "node:crypto"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { editCommand } from "../commands/env/edit"
import { reidentifyCommand } from "../commands/env/reidentify"
import { createDataKey, encryptData } from "../helpers/crypto"
import { decryptEnvironment } from "../helpers/decryptEnvironment"
import {
	createDoctorReport,
	migrateDoctorEnvironments,
} from "../helpers/doctor"
import { encryptDataKey } from "../helpers/encryptDataKey"
import { encryptEnvironment } from "../helpers/encryptEnvironment"
import { getEnvironmentByName } from "../helpers/getEnvironmentByName"
import { getKeyFingerprint } from "../helpers/getKeyFingerprint"

const createMockEditorScript = () => {
	const scriptPath = path.join(
		os.tmpdir(),
		`dotenc-edit-test-${Date.now()}-${Math.random().toString(36).slice(2)}.sh`,
	)

	writeFileSync(
		scriptPath,
		`#!/bin/sh
if [ "$1" = "--wait" ]; then
  FILE="$2"
else
  FILE="$1"
fi

{
  sed -n '1,/^# ---$/p' "$FILE"
  echo "UPDATED=1"
} > "$FILE.tmp"
mv "$FILE.tmp" "$FILE"
`,
		"utf-8",
	)
	Bun.spawnSync(["chmod", "+x", scriptPath])
	return scriptPath
}

describe("editCommand", () => {
	let workspace: string
	let homeDir: string
	let cwdSpy: ReturnType<typeof spyOn>
	let homedirSpy: ReturnType<typeof spyOn>
	let originalPrivateKeyEnv: string | undefined
	let originalHomeEnv: string | undefined
	let originalEditorEnv: string | undefined
	let editorScriptPath: string
	let originalExitCode: typeof process.exitCode

	beforeEach(async () => {
		workspace = mkdtempSync(path.join(os.tmpdir(), "dotenc-edit-workspace-"))
		homeDir = mkdtempSync(path.join(os.tmpdir(), "dotenc-edit-home-"))
		cwdSpy = spyOn(process, "cwd").mockReturnValue(workspace)
		homedirSpy = spyOn(os, "homedir").mockReturnValue(homeDir)
		originalExitCode = process.exitCode
		originalPrivateKeyEnv = process.env.DOTENC_PRIVATE_KEY
		originalHomeEnv = process.env.HOME
		originalEditorEnv = process.env.EDITOR

		const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519")
		const privateKeyPem = privateKey
			.export({ type: "pkcs8", format: "pem" })
			.toString("utf-8")
		await fs.mkdir(path.join(homeDir, ".ssh"), { recursive: true })
		await fs.writeFile(
			path.join(homeDir, ".ssh", "id_ed25519"),
			privateKeyPem,
			{
				encoding: "utf-8",
				mode: 0o600,
			},
		)

		const fingerprint = getKeyFingerprint(publicKey)
		const rawPublicKey = Buffer.from(
			publicKey.export({ type: "spki", format: "der" }).subarray(-32),
		)
		const dataKey = createDataKey()
		const encryptedDataKey = encryptDataKey(
			{
				algorithm: "ed25519",
				publicKey,
				rawPublicKey,
			},
			dataKey,
		)
		const encryptedContent = await encryptData(
			dataKey,
			"ORIGINAL=1\n",
			Buffer.from("test"),
		)
		dataKey.fill(0)

		const envPayload = {
			version: 2,
			keys: [
				{
					name: "alice",
					fingerprint,
					encryptedDataKey: encryptedDataKey.toString("base64"),
					algorithm: "ed25519" as const,
				},
			],
			encryptedContent: encryptedContent.toString("base64"),
		}

		await fs.mkdir(path.join(workspace, ".dotenc"), { recursive: true })
		await fs.writeFile(
			path.join(workspace, ".dotenc", "alice.pub"),
			publicKey.export({ type: "spki", format: "pem" }).toString("utf-8"),
			"utf-8",
		)

		await fs.writeFile(
			path.join(workspace, ".env.test.enc"),
			JSON.stringify(envPayload, null, 2),
			"utf-8",
		)

		process.env.HOME = homeDir
		delete process.env.DOTENC_PRIVATE_KEY
		editorScriptPath = createMockEditorScript()
		process.env.EDITOR = `${editorScriptPath} --wait`
	})

	afterEach(() => {
		// Bun 1.3.14/1.4.2 ignore undefined assignments to this non-configurable
		// accessor. Restore an unset exit status as success so a prior error
		// assertion cannot leave the runner exiting 1. Tests run with --isolate.
		process.exitCode = originalExitCode ?? 0
		cwdSpy.mockRestore()
		homedirSpy.mockRestore()
		rmSync(workspace, { recursive: true, force: true })
		if (existsSync(editorScriptPath)) {
			rmSync(editorScriptPath, { force: true })
		}
		rmSync(homeDir, { recursive: true, force: true })

		if (originalHomeEnv === undefined) {
			delete process.env.HOME
		} else {
			process.env.HOME = originalHomeEnv
		}

		if (originalPrivateKeyEnv === undefined) {
			delete process.env.DOTENC_PRIVATE_KEY
		} else {
			process.env.DOTENC_PRIVATE_KEY = originalPrivateKeyEnv
		}

		if (originalEditorEnv === undefined) {
			delete process.env.EDITOR
		} else {
			process.env.EDITOR = originalEditorEnv
		}
	})

	test("supports editor commands with arguments from config/env", async () => {
		await editCommand("test")

		const updated = await getEnvironmentByName("test")
		expect(updated.version).toBe(3)
		expect(updated.keys).toHaveLength(1)
		const decrypted = await decryptEnvironment("test")
		expect(decrypted).toBe("UPDATED=1")

		const tmpRaw = await fs.readFile(
			path.join(workspace, ".env.test.enc"),
			"utf-8",
		)
		const moved = path.join(workspace, ".env.moved.enc")
		await fs.rename(path.join(workspace, ".env.test.enc"), moved)
		expect(await fs.readFile(moved, "utf-8")).toBe(tmpRaw)
		expect(await decryptEnvironment("moved")).toBe("UPDATED=1")
		await fs.writeFile(editorScriptPath, '#!/bin/sh\necho "NEXT=2" >> "$1"\n', {
			mode: 0o700,
		})
		process.env.EDITOR = editorScriptPath
		await editCommand("moved")
		expect(JSON.parse(await fs.readFile(moved, "utf8")).id).toBe(
			JSON.parse(tmpRaw).id,
		)
	})
	test("doctor migrates valid legacy files, reports a failed authentication and can be retried", async () => {
		const sourcePath = path.join(workspace, ".env.test.enc")
		const original = await fs.readFile(sourcePath)
		const invalidPath = path.join(workspace, ".env.wrong-name.enc")
		await fs.copyFile(sourcePath, invalidPath)
		const preview = await createDoctorReport({ invocationDir: workspace })
		expect(
			preview.findings.find((f) => f.id === "repository.legacy-format")?.paths,
		).toEqual([".env.test.enc", ".env.wrong-name.enc"])
		expect(await fs.readFile(sourcePath)).toEqual(original)

		const result = await migrateDoctorEnvironments({ invocationDir: workspace })
		expect(result.exitCode).toBe(1)
		expect(
			result.passed.find((f) => f.id === "repository.migrated")?.paths,
		).toEqual([".env.test.enc"])
		expect(
			result.findings.find((f) => f.id === "repository.migration-failed")
				?.paths,
		).toEqual([".env.wrong-name.enc"])
		expect(await fs.readFile(invalidPath)).toEqual(original)
		const migrated = await fs.readFile(sourcePath)
		const parsed = JSON.parse(migrated.toString())
		expect(parsed.version).toBe(3)
		expect(parsed.keys).toEqual(JSON.parse(original.toString()).keys)
		expect(await decryptEnvironment("test")).toBe("ORIGINAL=1\n")
		expect(JSON.stringify(result)).not.toContain("ORIGINAL=1")

		await fs.unlink(invalidPath)
		const retry = await migrateDoctorEnvironments({ invocationDir: workspace })
		expect(
			retry.findings.every((f) => f.id !== "repository.migration-failed"),
		).toBe(true)
		expect(await fs.readFile(sourcePath)).toEqual(migrated)
	})

	test("reidentifies only the selected copy, preserving plaintext and recipient wrappers", async () => {
		await expect(reidentifyCommand("../bad")).rejects.toThrow(
			"Invalid environment name",
		)
		await expect(reidentifyCommand("test")).rejects.toThrow("Only v3")
		await editCommand("test")
		const original = path.join(workspace, ".env.test.enc")
		const copy = path.join(workspace, ".env.copy.enc")
		const before = await fs.readFile(original)
		await fs.copyFile(original, copy)
		await reidentifyCommand("copy")
		expect(await fs.readFile(original)).toEqual(before)
		const after = await getEnvironmentByName("copy")
		expect(after.version).toBe(3)
		if (after.version !== 3) throw new Error("Expected v3")
		expect(after.id).not.toBe(JSON.parse(before.toString()).id)
		expect(after.keys).toEqual(JSON.parse(before.toString()).keys)
		expect(await decryptEnvironment("copy")).toBe("UPDATED=1")
		const invalid = JSON.stringify({ ...after, id: crypto.randomUUID() })
		await fs.writeFile(copy, invalid)
		await expect(reidentifyCommand("copy")).rejects.toThrow()
		expect(await fs.readFile(copy, "utf8")).toBe(invalid)
	})

	test("rejects an edit when another writer has the lock and preserves the source", async () => {
		const target = path.join(workspace, ".env.test.enc")
		const before = await fs.readFile(target)
		const stage = path.join(
			workspace,
			`.dotenc-save-${crypto.createHash("sha256").update(path.basename(target)).digest("hex")}.lock`,
		)
		await fs.writeFile(stage, "occupied")
		await editCommand("test")
		expect(process.exitCode).toBe(1)
		expect(await fs.readFile(target)).toEqual(before)
		expect(await fs.readFile(stage, "utf8")).toBe("occupied")
	})

	test("a stale edit cannot overwrite a concurrently migrated environment", async () => {
		const source = await getEnvironmentByName("test")
		await editCommand("test")
		const file = path.join(workspace, ".env.test.enc")
		const migrated = await fs.readFile(file)
		await expect(
			encryptEnvironment("test", "STALE=1", {
				baseDir: workspace,
				sourceEnvironment: source,
				upgradeFormat: true,
			}),
		).rejects.toThrow("changed during the operation")
		expect(await fs.readFile(file)).toEqual(migrated)
		expect(
			(await fs.readdir(workspace)).filter((name) => name.endsWith(".lock")),
		).toEqual([])
	})

	test("leaves v2 byte-identical when the editor closes without changes", async () => {
		const target = path.join(workspace, ".env.test.enc")
		const before = await fs.readFile(target)
		process.env.EDITOR = "true"
		await editCommand("test")
		expect(await fs.readFile(target)).toEqual(before)
	})
	test.each([
		"nonzero exit",
		"editor signal",
		"editor discovery",
		"editor launch",
		"temporary write",
		"temporary read",
		"encryption failure",
	])("cleans plaintext before exiting on %s", async (failure) => {
		const scratch = path.join(workspace, "scratch")
		await fs.mkdir(scratch, { mode: 0o700 })
		const originalEnvelope = await fs.readFile(
			path.join(workspace, ".env.test.enc"),
		)
		let editor = editorScriptPath
		let setup = ""
		if (failure === "editor discovery") {
			await fs.mkdir(path.join(homeDir, ".dotenc"), { mode: 0o700 })
			await fs.writeFile(
				path.join(homeDir, ".dotenc", "config.json"),
				JSON.stringify({ editor: "unsafe;editor" }),
				{ mode: 0o600 },
			)
		} else if (failure === "editor launch") {
			editor = path.join(workspace, "missing-editor")
		} else if (failure === "temporary write") {
			// A real partial plaintext write followed by an I/O failure.
			setup = `
import fs from "node:fs/promises";
const write = fs.writeFile;
fs.writeFile = async (...args) => {
  await write(...args);
  throw new Error("Synthetic partial write failure");
};
`
		} else {
			const script = {
				"nonzero exit": "exit 7",
				"editor signal": "kill -TERM $$",
				"temporary read": 'rm "$1"',
				"encryption failure": 'printf "UPDATED=1\\n" >> "$1"\nrm .env.test.enc',
			}[failure]
			await fs.writeFile(editorScriptPath, `#!/bin/sh\n${script}\n`, {
				mode: 0o700,
			})
		}
		const runner = path.join(workspace, "edit-runner.ts")
		const commandPath = path.resolve(import.meta.dir, "../commands/env/edit.ts")
		await fs.writeFile(
			runner,
			`${setup}\nconst { editCommand } = await import(${JSON.stringify(commandPath)}); await editCommand("test");\n`,
		)
		const result = spawnSync(process.execPath, [runner], {
			cwd: workspace,
			env: {
				PATH: process.env.PATH,
				HOME: homeDir,
				TMPDIR: scratch,
				EDITOR: editor,
			},
			encoding: "utf-8",
			timeout: 15_000,
		})
		expect(result.error).toBeUndefined()
		expect(result.status).toBe(1)
		expect(result.stderr).toContain("Failed to edit environment")
		expect(result.stdout).not.toContain("ORIGINAL=1")
		expect(result.stderr).not.toContain("ORIGINAL=1")
		expect(await fs.readdir(scratch)).toEqual([])
		if (failure !== "encryption failure") {
			expect(await fs.readFile(path.join(workspace, ".env.test.enc"))).toEqual(
				originalEnvelope,
			)
		}
	})
	test.each([
		"exit",
		"signal",
	])("reports editor %s failure after cleaning up", async (failure) => {
		const scratch = path.join(workspace, "in-process-scratch")
		await fs.mkdir(scratch, { mode: 0o700 })
		await fs.writeFile(
			editorScriptPath,
			failure === "exit" ? "#!/bin/sh\nexit 7\n" : "#!/bin/sh\nkill -TERM $$\n",
			{ mode: 0o700 },
		)
		const originalTmpdir = process.env.TMPDIR
		process.env.TMPDIR = scratch
		const errorSpy = spyOn(console, "error").mockImplementation(() => {})
		try {
			await editCommand("test")
			expect(process.exitCode).toBe(1)
			expect(errorSpy).toHaveBeenCalledWith("\nFailed to edit environment.")
			expect(errorSpy).toHaveBeenCalledWith(
				failure === "exit"
					? "Editor exited with code 7"
					: "Editor terminated by signal SIGTERM",
			)
			expect(await fs.readdir(scratch)).toEqual([])
			expect(await decryptEnvironment("test")).toBe("ORIGINAL=1\n")
		} finally {
			if (originalTmpdir === undefined) delete process.env.TMPDIR
			else process.env.TMPDIR = originalTmpdir
			errorSpy.mockRestore()
		}
	})
})
