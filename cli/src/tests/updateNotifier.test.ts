import { describe, expect, mock, test } from "bun:test"
import { HomeConfigUnavailableError } from "../helpers/homeConfig"
import { maybeNotifyAboutUpdate } from "../helpers/updateNotifier"
import { isInteractive } from "../ui/tty"

type UpdateConfig = {
	lastCheckedAt?: string | null
	latestVersion?: string | null
	notifiedVersion?: string | null
}

const ansiPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g")
const stripAnsi = (value: string) => value.replace(ansiPattern, "")

const now = Date.parse("2026-02-18T12:00:00.000Z")

describe("maybeNotifyAboutUpdate", () => {
	test("logs update notice and persists notified version", async () => {
		let config: { update?: UpdateConfig | null; editor?: string | null } = {}
		const logs: string[] = []

		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			detectInstallMethod: () => "npm",
			now: () => now,
			args: ["dev", "echo"],
			currentVersion: "0.5.0",
			getHomeConfig: async () => config,
			setHomeConfig: async (next) => {
				config = next
			},
			fetchLatestVersion: async () => "0.6.0",
			log: (message: string) => {
				logs.push(message)
			},
		})

		expect(logs).toHaveLength(1)
		const rendered = stripAnsi(logs[0])
		expect(rendered).toContain("╭")
		expect(rendered).toContain("UPDATE AVAILABLE")
		expect(rendered).toContain("Update available: 0.5.0 -> 0.6.0")
		expect(rendered).toContain("Run dotenc update to update")
		expect(rendered).toContain("╰")
		expect(config.update?.notifiedVersion).toBe("0.6.0")
		expect(config.update?.latestVersion).toBe("0.6.0")
		expect(config.update?.lastCheckedAt).toBe(new Date(now).toISOString())
	})

	test.each([
		"run",
		"init",
		"whoami",
		"doctor",
		"mockupdate",
	])("does not check for %s", async (command) => {
		let fetchCalls = 0

		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			detectInstallMethod: () => "npm",
			now: () => now,
			args: [command],
			currentVersion: "0.5.0",
			getHomeConfig: async () => ({}),
			setHomeConfig: async () => {},
			fetchLatestVersion: async () => {
				fetchCalls += 1
				return "0.6.0"
			},
			log: () => {},
		})

		expect(fetchCalls).toBe(0)
	})

	test("does not fetch when home configuration fails closed", async () => {
		let readCalls = 0
		let fetchCalls = 0
		let persistCalls = 0
		const logs: string[] = []

		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			detectInstallMethod: () => "npm",
			now: () => now,
			args: ["dev", "echo"],
			currentVersion: "0.5.0",
			getHomeConfig: async () => {
				readCalls += 1
				throw new HomeConfigUnavailableError()
			},
			setHomeConfig: async () => {
				persistCalls += 1
			},
			fetchLatestVersion: async () => {
				fetchCalls += 1
				return "0.6.0"
			},
			log: (message: string) => {
				logs.push(message)
			},
		})

		expect(readCalls).toBe(1)
		expect(fetchCalls).toBe(0)
		expect(persistCalls).toBe(0)
		expect(logs).toHaveLength(0)
	})

	test("retains update fallback for other home configuration read errors", async () => {
		let fetchCalls = 0
		const logs: string[] = []

		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			detectInstallMethod: () => "npm",
			now: () => now,
			args: ["dev", "echo"],
			currentVersion: "0.5.0",
			getHomeConfig: async () => {
				throw new Error("transient read failure")
			},
			setHomeConfig: async () => {},
			fetchLatestVersion: async () => {
				fetchCalls += 1
				return "0.6.0"
			},
			log: (message: string) => {
				logs.push(message)
			},
		})

		expect(fetchCalls).toBe(1)
		expect(logs).toHaveLength(1)
	})

	test.each([
		"apt",
		"rpm",
		"apk",
		"aur",
	] as const)("does not check for updates for %s system package installs", async (installMethod) => {
		let fetchCalls = 0

		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			detectInstallMethod: () => installMethod,
			now: () => now,
			args: ["dev", "echo"],
			currentVersion: "0.5.0",
			getHomeConfig: async () => ({}),
			setHomeConfig: async () => {},
			fetchLatestVersion: async () => {
				fetchCalls += 1
				return "0.6.0"
			},
			log: () => {},
		})

		expect(fetchCalls).toBe(0)
	})

	test("skips checks for mockupdate command", async () => {
		let fetchCalls = 0

		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			detectInstallMethod: () => "npm",
			now: () => now,
			args: ["mockupdate"],
			currentVersion: "0.5.0",
			getHomeConfig: async () => ({}),
			setHomeConfig: async () => {},
			fetchLatestVersion: async () => {
				fetchCalls += 1
				return "0.6.0"
			},
			log: () => {},
		})

		expect(fetchCalls).toBe(0)
	})

	test("uses the recent cached version without fetching", async () => {
		let fetchCalls = 0
		const logs: string[] = []

		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			detectInstallMethod: () => "npm",
			now: () => now,
			args: ["dev", "echo"],
			currentVersion: "0.5.0",
			getHomeConfig: async () => ({
				update: {
					lastCheckedAt: "2026-02-18T11:59:00.000Z",
					latestVersion: "0.6.0",
				},
			}),
			setHomeConfig: async () => {},
			fetchLatestVersion: async () => {
				fetchCalls += 1
				return "0.7.0"
			},
			log: (message: string) => {
				logs.push(message)
			},
		})

		expect(fetchCalls).toBe(0)
		expect(logs).toHaveLength(1)
		expect(stripAnsi(logs[0])).toContain("Update available: 0.5.0 -> 0.6.0")
	})

	test("does not log when latest version is already notified", async () => {
		const logs: string[] = []

		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			detectInstallMethod: () => "npm",
			now: () => now,
			args: ["dev", "echo"],
			currentVersion: "0.5.0",
			getHomeConfig: async () => ({
				update: {
					lastCheckedAt: "2026-02-18T11:59:00.000Z",
					latestVersion: "0.6.0",
					notifiedVersion: "0.6.0",
				},
			}),
			setHomeConfig: async () => {},
			fetchLatestVersion: async () => "0.6.0",
			log: (message: string) => {
				logs.push(message)
			},
		})

		expect(logs).toHaveLength(0)
	})

	test.each([
		{ stdin: false, stdout: false },
		{ stdin: false, stdout: true },
		{ stdin: true, stdout: false },
	])("skips non-interactive dev with %j", async ({ stdin, stdout }) => {
		let calls = 0
		const unexpectedCall = () => {
			calls++
		}
		await maybeNotifyAboutUpdate({
			args: ["dev", "echo"],
			isInteractive: () => isInteractive({ isTTY: stdin }, { isTTY: stdout }),
			detectInstallMethod: () => {
				unexpectedCall()
				return "npm"
			},
			getHomeConfig: async () => {
				unexpectedCall()
				return {}
			},
			setHomeConfig: async () => unexpectedCall(),
			fetchLatestVersion: async () => {
				unexpectedCall()
				return "0.6.0"
			},
			log: unexpectedCall,
		})
		expect(calls).toBe(0)
	})

	test.each([
		{ age: 24 * 60 * 60 * 1000 - 1, fetches: 0 },
		{ age: 24 * 60 * 60 * 1000, fetches: 1 },
		{ age: 48 * 60 * 60 * 1000, fetches: 1 },
		{ age: -1, fetches: 1 },
	])("refreshes only an expired cache: %j", async ({ age, fetches }) => {
		let fetchCalls = 0
		let persistCalls = 0
		await maybeNotifyAboutUpdate({
			args: ["dev", "echo"],
			isInteractive: () => true,
			detectInstallMethod: () => "npm",
			now: () => now,
			currentVersion: "0.6.0",
			getHomeConfig: async () => ({
				update: {
					lastCheckedAt: new Date(now - age).toISOString(),
					latestVersion: "0.6.0",
				},
			}),
			fetchLatestVersion: async () => {
				fetchCalls++
				return "0.6.0"
			},
			setHomeConfig: async () => {
				persistCalls++
			},
			log: () => {},
		})
		expect(fetchCalls).toBe(fetches)
		expect(persistCalls).toBe(fetches)
	})

	test.each([
		undefined,
		null,
		"invalid date",
	])("refreshes a missing or invalid timestamp: %s", async (lastCheckedAt) => {
		let fetchCalls = 0
		await maybeNotifyAboutUpdate({
			args: ["dev", "echo"],
			isInteractive: () => true,
			detectInstallMethod: () => "npm",
			now: () => now,
			getHomeConfig: async () => ({ update: { lastCheckedAt } }),
			fetchLatestVersion: async () => {
				fetchCalls++
				return null
			},
			setHomeConfig: async () => {},
			log: () => {},
		})
		expect(fetchCalls).toBe(1)
	})

	test.each([
		null,
		"0.5.0",
		"0.6.0",
	])("caches the result %s across repeated invocations, including failures", async (latestVersion) => {
		let config: { update?: UpdateConfig | null; editor?: string | null } = {
			editor: "code --wait",
		}
		let clock = now
		let fetchCalls = 0
		const logs: string[] = []
		const notify = () =>
			maybeNotifyAboutUpdate({
				args: ["dev", "echo"],
				isInteractive: () => true,
				detectInstallMethod: () => "npm",
				now: () => clock,
				currentVersion: "0.5.0",
				getHomeConfig: async () => config,
				setHomeConfig: async (next) => {
					config = next
				},
				fetchLatestVersion: async () => {
					fetchCalls++
					return latestVersion
				},
				log: (message) => logs.push(message),
			})
		await notify()
		clock += 60 * 60 * 1000
		await notify()
		expect(fetchCalls).toBe(1)
		expect(logs).toHaveLength(latestVersion === "0.6.0" ? 1 : 0)
		expect(config.editor).toBe("code --wait")
		expect(config.update?.lastCheckedAt).toBe(new Date(now).toISOString())
		expect(config.update?.latestVersion).toBe(latestVersion)
		clock = now + 24 * 60 * 60 * 1000
		await notify()
		expect(fetchCalls).toBe(2)
		expect(logs).toHaveLength(latestVersion === "0.6.0" ? 1 : 0)
	})

	test.each([
		"vim",
		undefined,
	])("preserves an editor changed to %s while fetching", async (editor) => {
		let config: { editor?: string; update?: UpdateConfig | null } = {
			editor: "code --wait",
		}
		await maybeNotifyAboutUpdate({
			args: ["dev", "echo"],
			isInteractive: () => true,
			detectInstallMethod: () => "npm",
			runtimeVersions: {},
			now: () => now,
			currentVersion: "0.5.0",
			getHomeConfig: async () => config,
			setHomeConfig: async (next) => {
				config = { ...next, editor: next.editor ?? undefined }
			},
			fetchLatestVersion: async () => {
				config = editor ? { editor } : {}
				return "0.6.0"
			},
			log: () => {},
		})
		expect(config.editor).toBe(editor)
		expect(config.update?.latestVersion).toBe("0.6.0")
	})

	test("does not replace configuration when the persistence read fails", async () => {
		const setHomeConfig = mock(async () => {})
		let fetched = false
		await maybeNotifyAboutUpdate({
			args: ["dev", "echo"],
			isInteractive: () => true,
			detectInstallMethod: () => "npm",
			runtimeVersions: {},
			getHomeConfig: async () => {
				if (fetched) throw new Error("configuration became unreadable")
				return {}
			},
			setHomeConfig,
			fetchLatestVersion: async () => {
				fetched = true
				return null
			},
			log: () => {},
		})
		expect(fetched).toBe(true)
		expect(setHomeConfig).not.toHaveBeenCalled()
	})

	test("ignores persistence failures after checking", async () => {
		await expect(
			maybeNotifyAboutUpdate({
				args: ["dev", "echo"],
				isInteractive: () => true,
				detectInstallMethod: () => "npm",
				now: () => now,
				getHomeConfig: async () => ({}),
				setHomeConfig: async () => {
					throw new Error("read-only home")
				},
				fetchLatestVersion: async () => null,
				log: () => {},
			}),
		).resolves.toBeUndefined()
	})
})

describe("npm OpenSSL notice", () => {
	test("warns once per runtime version and still performs the update check", async () => {
		let config = {}
		const log = mock(() => {})
		const fetchLatestVersion = mock(async () => null)
		const deps = {
			isInteractive: () => true,
			args: ["dev"],
			detectInstallMethod: () => "npm" as const,
			runtimeVersions: { openssl: "3.5.8" },
			getHomeConfig: async () => config,
			setHomeConfig: async (next: typeof config) => {
				config = next
			},
			log,
			fetchLatestVersion,
		}
		await maybeNotifyAboutUpdate(deps)
		await maybeNotifyAboutUpdate(deps)
		expect(log).toHaveBeenCalledTimes(1)
		expect(fetchLatestVersion).toHaveBeenCalledTimes(1)
		expect(config).toMatchObject({
			update: { notifiedOpenSslVersion: "3.5.8", latestVersion: null },
		})
	})
	test("skips the OpenSSL notice when persistence fails and still fetches updates", async () => {
		const log = mock(() => {})
		const fetchLatestVersion = mock(async () => null)
		const deps = {
			isInteractive: () => true,
			args: ["dev"],
			detectInstallMethod: () => "npm" as const,
			runtimeVersions: { openssl: "3.5.8" },
			getHomeConfig: async () => ({}),
			setHomeConfig: async () => {
				throw new Error("read-only config")
			},
			log,
			fetchLatestVersion,
		}
		await maybeNotifyAboutUpdate(deps)
		await maybeNotifyAboutUpdate(deps)
		expect(log).not.toHaveBeenCalled()
		expect(fetchLatestVersion).toHaveBeenCalledTimes(2)
	})
	test("persists the runtime marker before displaying the notice", async () => {
		const events: string[] = []
		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			args: ["dev"],
			detectInstallMethod: () => "npm",
			runtimeVersions: { openssl: "3.5.8" },
			getHomeConfig: async () => ({}),
			setHomeConfig: async () => {
				events.push("persist")
			},
			log: () => {
				events.push("notice")
			},
			fetchLatestVersion: async () => {
				events.push("fetch")
				return null
			},
		})
		expect(events).toEqual(["persist", "notice", "fetch", "persist"])
	})

	test.each([
		null,
		"99.0.0",
	])("preserves unreadable config while checking latest %s", async (latest) => {
		const original =
			'{"editor":"trusted-editor --wait","update":{"notifiedVersion":42}}'
		let file = original
		const persist = mock(async (next: unknown) => {
			file = JSON.stringify(next)
		})
		const fetchLatestVersion = mock(async () => latest)
		const log = mock(() => {})
		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			args: ["dev"],
			currentVersion: "0.15.1",
			detectInstallMethod: () => "npm",
			runtimeVersions: { openssl: "3.5.8" },
			getHomeConfig: async () => {
				throw new Error("invalid update field")
			},
			setHomeConfig: persist,
			fetchLatestVersion,
			log,
		})
		expect(file).toBe(original)
		expect(persist).not.toHaveBeenCalled()
		expect(fetchLatestVersion).toHaveBeenCalledTimes(1)
		expect(log).toHaveBeenCalledTimes(latest ? 1 : 0)
	})

	test.each([
		"binary",
		"homebrew",
		"scoop",
		"unknown",
		"apt",
		"rpm",
		"apk",
		"aur",
	] as const)("does not warn for %s installations", async (method) => {
		const log = mock(() => {})
		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			args: ["dev"],
			detectInstallMethod: () => method,
			runtimeVersions: { openssl: "3.5.8" },
			getHomeConfig: async () => ({}),
			setHomeConfig: async () => {},
			fetchLatestVersion: async () => null,
			log,
		})
		expect(log).not.toHaveBeenCalled()
	})
	test("does not warn outside dev", async () => {
		const log = mock(() => {})
		await maybeNotifyAboutUpdate({
			isInteractive: () => true,
			args: ["run"],
			detectInstallMethod: () => "npm",
			runtimeVersions: { openssl: "3.5.8" },
			log,
		})
		expect(log).not.toHaveBeenCalled()
	})
})
