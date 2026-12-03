import { spawnSync } from "node:child_process"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, test } from "bun:test"

test("a repository-controlled public-key link cannot block dev", () => {
	const root = mkdtempSync(path.join(os.tmpdir(), "dotenc-e2e-legacy-link-"))
	const home = path.join(root, "home")
	const workspace = path.join(root, "workspace")
	mkdirSync(home)
	mkdirSync(path.join(workspace, ".dotenc"), { recursive: true })
	const fifo = path.join(root, "synthetic-fifo")
	const alias = path.join(workspace, ".dotenc", "alice.pub")
	const cliRuntime =
		process.env.DOTENC_E2E_CLI_RUNTIME === "node" ? "node" : process.execPath
	const cliPath =
		process.env.DOTENC_E2E_CLI_PATH ??
		(process.env.DOTENC_E2E_CLI_RUNTIME === "node"
			? "/app/cli/dist/cli.js"
			: "/app/cli/src/cli.ts")
	const runDev = () =>
		spawnSync(cliRuntime, [cliPath, "dev", "echo", "synthetic-ok"], {
			cwd: workspace,
			env: { ...process.env, HOME: home },
			encoding: "utf8",
			timeout: 5_000,
		})

	try {
		const baseline = runDev()
		expect(baseline.error).toBeUndefined()
		expect(baseline.status).toBe(1)
		expect(baseline.stderr).toContain("environment development not found")

		execFileSync("mkfifo", [fifo])
		symlinkSync(fifo, alias)
		const withLink = runDev()
		expect(withLink.error).toBeUndefined()
		expect(withLink.status).toBe(1)
		expect(withLink.stderr).toContain("environment development not found")
	} finally {
		rmSync(root, { recursive: true, force: true })
	}
})
