import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const cli = path.resolve(import.meta.dir, "../cli.ts")
const roots: string[] = []

const fixture = async (
	interactive: boolean,
	release: unknown = { version: "999.0.0" },
) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "dotenc-update-cli-"))
	roots.push(root)
	const marker = path.join(root, "fetches")
	const preload = path.join(root, "preload.ts")
	await fs.writeFile(
		preload,
		`import { appendFile } from "node:fs/promises";
${interactive ? 'Object.defineProperty(process.stdin, "isTTY", { value: true }); Object.defineProperty(process.stdout, "isTTY", { value: true });' : ""}
globalThis.fetch = async (url) => {
  if (url !== "https://registry.npmjs.org/@dotenc%2fcli/latest") throw Error("unexpected registry URL");
  await appendFile(${JSON.stringify(marker)}, "fetch\\n");
  return new Response(${JSON.stringify(JSON.stringify(release))});
};
`,
	)
	return { root, marker, preload }
}

const invoke = async (
	{ root, preload }: Awaited<ReturnType<typeof fixture>>,
	args: readonly string[],
) => {
	const child = Bun.spawn(
		[process.execPath, "--preload", preload, cli, ...args],
		{
			cwd: root,
			env: {
				PATH: process.env.PATH,
				SystemRoot: process.env.SystemRoot,
				HOME: root,
				USERPROFILE: root,
				NO_COLOR: "1",
			},
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
			timeout: 4_000,
			killSignal: "SIGKILL",
		},
	)
	try {
		const [status, stdout, stderr] = await Promise.all([
			child.exited,
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
		])
		return { status, output: stdout + stderr }
	} finally {
		if (child.exitCode === null) child.kill("SIGKILL")
		await child.exited
	}
}

afterEach(async () => {
	for (const root of roots.splice(0))
		await fs.rm(root, { recursive: true, force: true })
})

describe("CLI update check boundaries", () => {
	test.skipIf(process.platform === "win32")(
		"dev reports a confirmed format update on both fresh and cached checks",
		async () => {
			const files = await fixture(true, {
				version: "999.0.0",
				dotenc: { environmentFormats: [3, 4] },
			})
			const file = path.join(files.root, ".env.development.enc")
			await fs.writeFile(file, '{"version":4}')
			const args = ["dev", "--local-only", "echo", "child-started"]
			for (let i = 0; i < 2; i++) {
				const result = await invoke(files, args)
				expect(result.status).toBe(1)
				expect(result.output).toContain("Environment format v4")
				expect(result.output).toContain("CLI 999.0.0 supports v4")
				expect(result.output).not.toContain("child-started")
			}
			expect(await fs.readFile(files.marker, "utf8")).toBe("fetch\n")
			expect(await fs.readFile(file, "utf8")).toBe('{"version":4}')
		},
	)

	test.skipIf(process.platform === "win32").each([
		{
			release: {
				version: "999.0.0",
				dotenc: { environmentFormats: [1, 2, 3] },
			},
			hint: "does not list support for v4",
		},
		{ release: { version: "999.0.0" }, hint: "Check the dotenc release notes" },
		{ release: null, hint: "Check the dotenc release notes" },
	])(
		"dev handles unconfirmed compatibility for a requested personal profile",
		async ({ release, hint }) => {
			const files = await fixture(true, release)
			await fs.writeFile(
				path.join(files.root, ".env.personal.alice.enc"),
				'{"version":4}',
			)
			const result = await invoke(files, [
				"dev",
				"--local-only",
				"--profile",
				"alice",
				"--strict",
				"echo",
				"child-started",
			])
			expect(result.status).toBe(1)
			expect(result.output).toContain("personal.alice: Environment format v4")
			expect(result.output).toContain(hint)
			expect(result.output).not.toContain("supports v4")
			expect(result.output).not.toContain("child-started")
		},
	)

	test.each([
		{ interactive: false, args: ["dev", "--local-only"] },
		{ interactive: true, args: ["run", "--local-only", "-e", "development"] },
	])("reports newer formats offline for $args", async ({
		interactive,
		args,
	}) => {
		const files = await fixture(interactive)
		await fs.writeFile(
			path.join(files.root, ".env.development.enc"),
			'{"version":4}',
		)
		const result = await invoke(files, [...args, "echo", "child-started"])
		expect(result.status).toBe(1)
		expect(result.output).toContain("Environment format v4")
		expect(result.output).not.toContain("child-started")
		expect(await Bun.file(files.marker).exists()).toBe(false)
	})

	test.each([
		{ args: ["run", "-e", "missing", "echo", "ok"], status: 1 },
		{ args: ["init", "--help"], status: 0 },
		{ args: ["dev", "--help"], status: 0 },
		{ args: ["dev", "--profile", "alice", "--help"], status: 0 },
		{ args: ["dev"], status: 1 },
	])("does not check for interactive %j", async ({ args, status }) => {
		const files = await fixture(true)
		const result = await invoke(files, args)
		expect(result.status).toBe(status)
		expect(await Bun.file(files.marker).exists()).toBe(false)
		expect(
			await Bun.file(path.join(files.root, ".dotenc/config.json")).exists(),
		).toBe(false)
		expect(result.output).not.toContain("UPDATE AVAILABLE")
	})

	test("piped dev performs no network or home-configuration writes", async () => {
		const files = await fixture(false)
		const result = await invoke(files, ["dev", "echo", "ok"])
		expect(result.status).toBe(1)
		expect(await Bun.file(files.marker).exists()).toBe(false)
		expect(
			await Bun.file(path.join(files.root, ".dotenc/config.json")).exists(),
		).toBe(false)
		expect(result.output).not.toContain("UPDATE AVAILABLE")
	})

	test.skipIf(process.platform === "win32")(
		"interactive dev reuses its persisted cache in a second CLI process",
		async () => {
			const files = await fixture(true)
			const first = await invoke(files, ["dev", "echo", "ok"])
			const second = await invoke(files, ["dev", "echo", "ok"])
			expect(first.status).toBe(1)
			expect(second.status).toBe(1)
			expect(first.output).toContain("UPDATE AVAILABLE")
			expect(second.output).not.toContain("UPDATE AVAILABLE")
			expect(await fs.readFile(files.marker, "utf8")).toBe("fetch\n")
			const config = await Bun.file(
				path.join(files.root, ".dotenc/config.json"),
			).json()
			expect(config.update.latestVersion).toBe("999.0.0")
			expect(config.update.notifiedVersion).toBe("999.0.0")
			expect(Number.isFinite(Date.parse(config.update.lastCheckedAt))).toBe(
				true,
			)
		},
	)

	test.skipIf(process.platform !== "win32")(
		"interactive dev skips update checks when home configuration is unavailable",
		async () => {
			const files = await fixture(true)
			const result = await invoke(files, ["dev", "echo", "ok"])
			expect(result.status).toBe(1)
			expect(await Bun.file(files.marker).exists()).toBe(false)
			expect(
				await Bun.file(path.join(files.root, ".dotenc/config.json")).exists(),
			).toBe(false)
			expect(result.output).not.toContain("UPDATE AVAILABLE")
		},
	)
})
