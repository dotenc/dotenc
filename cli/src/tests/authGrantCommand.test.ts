import { beforeEach, describe, expect, mock, spyOn, test } from "bun:test"
import path from "node:path"

const CWD = "/tmp/dotenc-grant-test"

const chooseEnvironmentPrompt = mock(async (_msg: string) => "production")
const choosePublicKeyPrompt = mock(async (_msg: string) => "alice")
const decryptEnvironment = mock(async (_name: string) => "API_KEY=secret")
const getPublicKeyByName = mock(async (_name: string) => ({}))
const encryptEnvironment = mock(
	async (_name: string, _content: string, _options?: object) => {},
)
const validateEnvironmentName = mock((name: string) =>
	name === "invalid"
		? { valid: false as const, reason: "invalid environment" }
		: { valid: true as const },
)

mock.module("../prompts/chooseEnvironment", () => ({ chooseEnvironmentPrompt }))
mock.module("../prompts/choosePublicKey", () => ({ choosePublicKeyPrompt }))
mock.module("../helpers/decryptEnvironment", () => ({
	decryptEnvironment,
	decryptEnvironmentData: decryptEnvironment,
	loadDecryptedEnvironment: async (name: string) => ({
		environment: { version: 2 },
		content: await decryptEnvironment(name),
	}),
}))
mock.module("../helpers/getPublicKeyByName", () => ({ getPublicKeyByName }))
mock.module("../helpers/encryptEnvironment", () => ({ encryptEnvironment }))
mock.module("../helpers/validateEnvironmentName", () => ({
	validateEnvironmentName,
}))

const { grantCommand } = await import("../commands/auth/grant")

describe("grantCommand", () => {
	beforeEach(() => {
		chooseEnvironmentPrompt.mockClear()
		choosePublicKeyPrompt.mockClear()
		decryptEnvironment.mockClear()
		getPublicKeyByName.mockClear()
		encryptEnvironment.mockClear()
		validateEnvironmentName.mockClear()
	})

	test("prompts for missing args and grants access", async () => {
		const cwdSpy = spyOn(process, "cwd").mockReturnValue(CWD)
		chooseEnvironmentPrompt.mockImplementation(async () => "production")
		choosePublicKeyPrompt.mockImplementation(async () => "alice")
		decryptEnvironment.mockImplementation(async () => "API_KEY=secret")
		getPublicKeyByName.mockImplementation(async () => ({}))
		encryptEnvironment.mockImplementation(async () => {})

		await grantCommand("", "")

		expect(chooseEnvironmentPrompt).toHaveBeenCalledTimes(1)
		expect(choosePublicKeyPrompt).toHaveBeenCalledTimes(1)
		expect(decryptEnvironment).toHaveBeenCalledWith("production")
		expect(getPublicKeyByName).toHaveBeenCalledWith("alice")
		expect(encryptEnvironment).toHaveBeenCalledWith(
			"production",
			"API_KEY=secret",
			{
				grantPublicKeys: ["alice"],
				baseDir: CWD,
				sourceEnvironment: { version: 2 },
			},
		)
		cwdSpy.mockRestore()
	})

	test("encrypts to cwd, not projectRoot, in a monorepo", async () => {
		const SUBDIR = path.join("/workspace", "packages", "web")
		const cwdSpy = spyOn(process, "cwd").mockReturnValue(SUBDIR)
		decryptEnvironment.mockImplementation(async () => "API_KEY=secret")
		getPublicKeyByName.mockImplementation(async () => ({}))
		encryptEnvironment.mockImplementation(async () => {})

		await grantCommand("production", "alice")

		const options = encryptEnvironment.mock.calls[0]?.[2] as {
			baseDir?: string
		}
		expect(options?.baseDir).toBe(SUBDIR)
		cwdSpy.mockRestore()
	})

	test("exits on invalid environment name", async () => {
		const cwdSpy = spyOn(process, "cwd").mockReturnValue(CWD)
		const logErrorSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(grantCommand("invalid", "alice")).rejects.toThrow("exit(1)")

		expect(exitSpy).toHaveBeenCalledWith(1)
		expect(decryptEnvironment).not.toHaveBeenCalled()
		expect(String(logErrorSpy.mock.calls[0]?.[0])).toContain(
			"invalid environment",
		)
		logErrorSpy.mockRestore()
		exitSpy.mockRestore()
		cwdSpy.mockRestore()
	})

	test("exits when decryption fails", async () => {
		const cwdSpy = spyOn(process, "cwd").mockReturnValue(CWD)
		const logErrorSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})
		decryptEnvironment.mockImplementation(async () => {
			throw new Error("decrypt failed")
		})

		await expect(grantCommand("production", "alice")).rejects.toThrow("exit(1)")

		expect(exitSpy).toHaveBeenCalledWith(1)
		expect(logErrorSpy).toHaveBeenCalledWith("decrypt failed")
		logErrorSpy.mockRestore()
		exitSpy.mockRestore()
		cwdSpy.mockRestore()
	})

	test("exits when public key lookup fails", async () => {
		const cwdSpy = spyOn(process, "cwd").mockReturnValue(CWD)
		const logErrorSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})
		decryptEnvironment.mockImplementation(async () => "API_KEY=secret")
		getPublicKeyByName.mockImplementation(async () => {
			throw new Error("key not found")
		})

		await expect(grantCommand("production", "alice")).rejects.toThrow("exit(1)")

		expect(exitSpy).toHaveBeenCalledWith(1)
		expect(logErrorSpy).toHaveBeenCalledWith("key not found")
		logErrorSpy.mockRestore()
		exitSpy.mockRestore()
		cwdSpy.mockRestore()
	})

	test("exits when encryption fails", async () => {
		const cwdSpy = spyOn(process, "cwd").mockReturnValue(CWD)
		const logErrorSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})
		decryptEnvironment.mockImplementation(async () => "API_KEY=secret")
		getPublicKeyByName.mockImplementation(async () => ({}))
		encryptEnvironment.mockImplementation(async () => {
			throw new Error("encrypt failed")
		})

		await expect(grantCommand("production", "alice")).rejects.toThrow("exit(1)")

		expect(exitSpy).toHaveBeenCalledWith(1)
		expect(logErrorSpy).toHaveBeenCalledWith("encrypt failed")
		logErrorSpy.mockRestore()
		exitSpy.mockRestore()
		cwdSpy.mockRestore()
	})
})
