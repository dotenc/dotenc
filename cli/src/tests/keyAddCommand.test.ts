import { beforeEach, describe, expect, mock, spyOn, test } from "bun:test"
import crypto from "node:crypto"
import * as realFs from "node:fs"
import * as realFsPromises from "node:fs/promises"
import realOs from "node:os"
import path from "node:path"
import type { KeyCandidate } from "../helpers/keyCandidate"

const CWD = "/workspace"
const HOME = "/home/tester"
const SSH_KEY_PATH = path.join(HOME, ".ssh", "id_ed25519")

// Per-test state
let writes: Map<string, string>
let createdDirs: Set<string>
let existingPaths: Set<string>
let readableFiles: Map<string, string>

// Module-level mocks
const existsSyncMock = mock((_p: unknown) => false)
const readFileMock = mock(async (_p: unknown, _enc?: unknown) => {
	const value = readableFiles?.get(String(_p))
	if (value === undefined) throw new Error(`ENOENT: ${String(_p)}`)
	return value
})
const mkdirMock = mock(async (_p: unknown) => {
	const normalized = String(_p)
	createdDirs?.add(normalized)
	existingPaths?.add(normalized)
})
const writeFileMock = mock(
	async (_p: unknown, data: unknown, _opts?: unknown) => {
		const normalized = String(_p)
		writes?.set(normalized, String(data))
		existingPaths?.add(normalized)
	},
)

const resolveProjectRootMock = mock(() => CWD)
const validateKeyNameMock = mock((_name: string) => ({
	valid: true as boolean,
	reason: undefined as string | undefined,
}))
const validatePublicKeyMock = mock((_key: unknown) => ({
	valid: true as boolean,
	reason: undefined as string | undefined,
}))
const isPassphraseProtectedMock = mock((_content: string) => false)
const parseOpenSSHPrivateKeyMock = mock(
	(_content: string) => null as crypto.KeyObject | null,
)
function makeKeyCandidate(
	name = "id_ed25519",
	source: KeyCandidate["source"] = "filesystem",
): KeyCandidate {
	const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519")
	return {
		source,
		selector: source === "1password" ? "1password:account:vault:item" : name,
		name,
		hint: "ed25519",
		group:
			source === "1password"
				? { id: "1password:account", label: "1Password - example" }
				: { id: "filesystem", label: "Local - ~/.ssh" },
		publicKey,
		fingerprint: "fingerprint",
		algorithm: "ed25519",
		loadPrivateKey: async () => ({
			name,
			privateKey,
			fingerprint: "fingerprint",
			algorithm: "ed25519",
		}),
	}
}
const chooseKeyCandidatePromptMock = mock(
	async (_message: string): Promise<KeyCandidate> => makeKeyCandidate(),
)
const inputKeyPromptMock = mock(async (_message: string) => "")
const inputNamePromptMock = mock(async (_message: string) => "alice")
const promptSelectMock = mock(async () => "paste" as "choose" | "paste")

mock.module("node:fs", () => ({ ...realFs, existsSync: existsSyncMock }))
mock.module("node:fs/promises", () => ({
	...realFsPromises,
	default: {
		...realFsPromises,
		readFile: readFileMock,
		mkdir: mkdirMock,
		writeFile: writeFileMock,
	},
}))
mock.module("node:os", () => ({ default: { ...realOs, homedir: () => HOME } }))
mock.module("../helpers/resolveProjectRoot", () => ({
	resolveProjectRoot: resolveProjectRootMock,
}))
mock.module("../helpers/validateKeyName", () => ({
	validateKeyName: validateKeyNameMock,
}))
mock.module("../helpers/validatePublicKey", () => ({
	validatePublicKey: validatePublicKeyMock,
}))
mock.module("../helpers/isPassphraseProtected", () => ({
	isPassphraseProtected: isPassphraseProtectedMock,
}))
mock.module("../helpers/parseOpenSSHKey", () => ({
	parseOpenSSHPrivateKey: parseOpenSSHPrivateKeyMock,
}))
mock.module("../prompts/chooseKeyCandidate", () => ({
	chooseKeyCandidatePrompt: chooseKeyCandidatePromptMock,
}))
mock.module("../prompts/inputKey", () => ({
	inputKeyPrompt: inputKeyPromptMock,
}))
mock.module("../prompts/inputName", () => ({
	inputNamePrompt: inputNamePromptMock,
}))
mock.module("../ui/prompts", () => ({ promptSelect: promptSelectMock }))

const { keyAddCommand } = await import("../commands/key/add")

beforeEach(() => {
	writes = new Map()
	createdDirs = new Set()
	existingPaths = new Set([SSH_KEY_PATH])
	readableFiles = new Map()

	const { privateKey } = crypto.generateKeyPairSync("ed25519")
	const privatePem = privateKey
		.export({ type: "pkcs8", format: "pem" })
		.toString("utf-8")
	readableFiles.set(SSH_KEY_PATH, privatePem)

	existsSyncMock.mockImplementation((p) => existingPaths.has(String(p)))
	readFileMock.mockImplementation(async (p, _enc) => {
		const value = readableFiles.get(String(p))
		if (value === undefined) throw new Error(`ENOENT: ${String(p)}`)
		return value
	})
	mkdirMock.mockImplementation(async (p) => {
		createdDirs.add(String(p))
		existingPaths.add(String(p))
	})
	writeFileMock.mockImplementation(async (p, data, _opts) => {
		writes.set(String(p), String(data))
		existingPaths.add(String(p))
	})
	resolveProjectRootMock.mockImplementation(() => CWD)
	validateKeyNameMock.mockImplementation(() => ({
		valid: true,
		reason: undefined,
	}))
	validatePublicKeyMock.mockImplementation(() => ({
		valid: true,
		reason: undefined,
	}))
	isPassphraseProtectedMock.mockImplementation(() => false)
	parseOpenSSHPrivateKeyMock.mockImplementation(() => null)
	chooseKeyCandidatePromptMock.mockImplementation(async () =>
		makeKeyCandidate(),
	)
	inputKeyPromptMock.mockImplementation(async () => "")
	inputNamePromptMock.mockImplementation(async () => "alice")
	promptSelectMock.mockImplementation(async () => "paste")

	delete process.env.DOTENC_PRIVATE_KEY_PASSPHRASE
})

describe("keyAddCommand", () => {
	test("rejects when --from-ssh path does not exist", async () => {
		existsSyncMock.mockImplementation(() => false)

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(
			keyAddCommand("alice", { fromSsh: "~/.ssh/id_missing" }),
		).rejects.toThrow("exit(1)")
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("rejects passphrase-protected SSH key content", async () => {
		isPassphraseProtectedMock.mockImplementation(() => true)

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(
			keyAddCommand("alice", { fromSsh: "~/.ssh/id_ed25519" }),
		).rejects.toThrow("exit(1)")
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("supports passphrase-protected --from-ssh when DOTENC_PRIVATE_KEY_PASSPHRASE is provided", async () => {
		const { privateKey } = crypto.generateKeyPairSync("ed25519")
		const encryptedPrivatePem = privateKey
			.export({
				type: "pkcs8",
				format: "pem",
				cipher: "aes-256-cbc",
				passphrase: "secret",
			})
			.toString("utf-8")

		readableFiles.set(SSH_KEY_PATH, encryptedPrivatePem)
		isPassphraseProtectedMock.mockImplementation(() => true)
		process.env.DOTENC_PRIVATE_KEY_PASSPHRASE = "secret"

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand("alice", { fromSsh: "~/.ssh/id_ed25519" })

		expect(writes.has(path.join(CWD, ".dotenc", "alice.pub"))).toBe(true)
		logSpy.mockRestore()
	})

	test("accepts --from-ssh private key and writes normalized .pub file", async () => {
		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand("alice", { fromSsh: "~/.ssh/id_ed25519" })

		expect(writes.has(path.join(CWD, ".dotenc", "alice.pub"))).toBe(true)
		expect(
			logSpy.mock.calls.some((call) =>
				String(call[0]).includes("added successfully"),
			),
		).toBe(true)
		logSpy.mockRestore()
	})

	test("falls back to parsed OpenSSH private key for --from-ssh", async () => {
		const { privateKey } = crypto.generateKeyPairSync("ed25519")
		readableFiles.set(SSH_KEY_PATH, "OPENSSH-PRIVATE-KEY")

		const origCreatePrivateKey = crypto.createPrivateKey.bind(crypto)
		const privKeySpy = spyOn(crypto, "createPrivateKey").mockImplementation(
			() => {
				throw new Error("parse failed")
			},
		)
		parseOpenSSHPrivateKeyMock.mockImplementation(() => privateKey)

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand("alice", { fromSsh: "~/.ssh/id_ed25519" })

		expect(writes.size).toBe(1)
		privKeySpy.mockRestore()
		logSpy.mockRestore()
		// Avoid unused variable warning
		void origCreatePrivateKey
	})

	test("uses public-key fallback when --from-ssh private key parse fails", async () => {
		const { publicKey } = crypto.generateKeyPairSync("ed25519")
		const publicPem = publicKey
			.export({ type: "spki", format: "pem" })
			.toString("utf-8")

		readableFiles.set(SSH_KEY_PATH, publicPem)
		const privKeySpy = spyOn(crypto, "createPrivateKey").mockImplementation(
			() => {
				throw new Error("not a private key")
			},
		)
		parseOpenSSHPrivateKeyMock.mockImplementation(() => null)

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand("alice", { fromSsh: "~/.ssh/id_ed25519" })

		expect(writes.size).toBe(1)
		privKeySpy.mockRestore()
		logSpy.mockRestore()
	})

	test("logs details when --from-ssh content is invalid", async () => {
		readableFiles.set(SSH_KEY_PATH, "not a key")
		const privKeySpy = spyOn(crypto, "createPrivateKey").mockImplementation(
			() => {
				throw new Error("private parse failed")
			},
		)
		const pubKeySpy = spyOn(crypto, "createPublicKey").mockImplementation(
			() => {
				throw new Error("public parse failed")
			},
		)
		parseOpenSSHPrivateKeyMock.mockImplementation(() => null)

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(
			keyAddCommand("alice", { fromSsh: "~/.ssh/id_ed25519" }),
		).rejects.toThrow("exit(1)")

		const errors = errSpy.mock.calls.map((c) => String(c[0]))
		expect(errors.some((m) => m.includes("Invalid SSH key format"))).toBe(true)
		expect(errors.some((m) => m.includes("public parse failed"))).toBe(true)
		privKeySpy.mockRestore()
		pubKeySpy.mockRestore()
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("rejects when --from-file path does not exist", async () => {
		existsSyncMock.mockImplementation(
			(p) => String(p) === path.join(CWD, ".dotenc"),
		)

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(
			keyAddCommand("alice", { fromFile: "/tmp/missing.pem" }),
		).rejects.toThrow("exit(1)")
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("rejects passphrase-protected --from-file keys", async () => {
		const { privateKey } = crypto.generateKeyPairSync("ed25519")
		const privatePem = privateKey
			.export({ type: "pkcs8", format: "pem" })
			.toString("utf-8")
		const fromFilePath = "/tmp/key.pem"

		existingSyncSetup([path.join(CWD, ".dotenc"), fromFilePath])
		readableFiles.set(fromFilePath, privatePem)
		isPassphraseProtectedMock.mockImplementation(() => true)

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(
			keyAddCommand("alice", { fromFile: fromFilePath }),
		).rejects.toThrow("exit(1)")
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("supports passphrase-protected --from-file when DOTENC_PRIVATE_KEY_PASSPHRASE is provided", async () => {
		const { privateKey } = crypto.generateKeyPairSync("ed25519")
		const encryptedPrivatePem = privateKey
			.export({
				type: "pkcs8",
				format: "pem",
				cipher: "aes-256-cbc",
				passphrase: "secret",
			})
			.toString("utf-8")
		const fromFilePath = "/tmp/key.pem"

		existingSyncSetup([path.join(CWD, ".dotenc"), fromFilePath])
		readableFiles.set(fromFilePath, encryptedPrivatePem)
		isPassphraseProtectedMock.mockImplementation(() => true)
		process.env.DOTENC_PRIVATE_KEY_PASSPHRASE = "secret"

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand("alice", { fromFile: fromFilePath })

		expect(writes.has(path.join(CWD, ".dotenc", "alice.pub"))).toBe(true)
		logSpy.mockRestore()
	})

	test("falls back to private key parse for --from-file", async () => {
		const { privateKey } = crypto.generateKeyPairSync("ed25519")
		const privatePem = privateKey
			.export({ type: "pkcs8", format: "pem" })
			.toString("utf-8")
		const fromFilePath = "/tmp/key.pem"

		existingSyncSetup([path.join(CWD, ".dotenc"), fromFilePath])
		readableFiles.set(fromFilePath, privatePem)

		const originalCreatePublicKey = crypto.createPublicKey.bind(crypto)
		let publicKeyCalls = 0
		const pubKeySpy = spyOn(crypto, "createPublicKey").mockImplementation(
			(input: unknown) => {
				publicKeyCalls++
				if (publicKeyCalls === 1) throw new Error("not public pem")
				return originalCreatePublicKey(input as crypto.KeyObject)
			},
		)

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand("alice", { fromFile: fromFilePath })

		expect(writes.size).toBe(1)
		pubKeySpy.mockRestore()
		logSpy.mockRestore()
	})

	test("falls back to OpenSSH parser for --from-file", async () => {
		const { privateKey } = crypto.generateKeyPairSync("ed25519")
		const privatePem = privateKey
			.export({ type: "pkcs8", format: "pem" })
			.toString("utf-8")
		const fromFilePath = "/tmp/key.pem"

		existingSyncSetup([path.join(CWD, ".dotenc"), fromFilePath])
		readableFiles.set(fromFilePath, "OPENSSH PRIVATE KEY")

		// Create key object before spying so the mock can return it without calling the spy
		const parsedKey = crypto.createPrivateKey(privatePem)

		const originalCreatePublicKey = crypto.createPublicKey.bind(crypto)
		let createPublicKeyCalls = 0
		const pubKeySpy = spyOn(crypto, "createPublicKey").mockImplementation(
			(input: unknown) => {
				createPublicKeyCalls++
				if (createPublicKeyCalls === 1) throw new Error("bad public key")
				return originalCreatePublicKey(input as crypto.KeyObject)
			},
		)
		const privKeySpy = spyOn(crypto, "createPrivateKey").mockImplementation(
			() => {
				throw new Error("bad private key")
			},
		)
		parseOpenSSHPrivateKeyMock.mockImplementation(() => parsedKey)

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand("alice", { fromFile: fromFilePath })

		expect(writes.size).toBe(1)
		pubKeySpy.mockRestore()
		privKeySpy.mockRestore()
		logSpy.mockRestore()
	})

	test("rejects invalid --from-file content", async () => {
		const fromFilePath = "/tmp/key.pem"

		existingSyncSetup([path.join(CWD, ".dotenc"), fromFilePath])
		readableFiles.set(fromFilePath, "not a key")

		const pubKeySpy = spyOn(crypto, "createPublicKey").mockImplementation(
			() => {
				throw new Error("bad public key")
			},
		)
		const privKeySpy = spyOn(crypto, "createPrivateKey").mockImplementation(
			() => {
				throw new Error("bad private key")
			},
		)
		parseOpenSSHPrivateKeyMock.mockImplementation(() => null)

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(
			keyAddCommand("alice", { fromFile: fromFilePath }),
		).rejects.toThrow("exit(1)")

		expect(
			errSpy.mock.calls.some((c) =>
				String(c[0]).includes("Invalid key format"),
			),
		).toBe(true)
		pubKeySpy.mockRestore()
		privKeySpy.mockRestore()
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("rejects passphrase-protected --from-string key without passphrase", async () => {
		isPassphraseProtectedMock.mockImplementation(() => true)

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(keyAddCommand("alice", { fromString: "any" })).rejects.toThrow(
			"exit(1)",
		)
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("supports passphrase-protected --from-string when DOTENC_PRIVATE_KEY_PASSPHRASE is provided", async () => {
		const { privateKey } = crypto.generateKeyPairSync("ed25519")
		const encryptedPrivatePem = privateKey
			.export({
				type: "pkcs8",
				format: "pem",
				cipher: "aes-256-cbc",
				passphrase: "secret",
			})
			.toString("utf-8")

		isPassphraseProtectedMock.mockImplementation(() => true)
		process.env.DOTENC_PRIVATE_KEY_PASSPHRASE = "secret"

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand("alice", { fromString: encryptedPrivatePem })

		expect(writes.has(path.join(CWD, ".dotenc", "alice.pub"))).toBe(true)
		logSpy.mockRestore()
	})

	test("rejects invalid --from-string content", async () => {
		const pubKeySpy = spyOn(crypto, "createPublicKey").mockImplementation(
			() => {
				throw new Error("bad public key")
			},
		)
		const privKeySpy = spyOn(crypto, "createPrivateKey").mockImplementation(
			() => {
				throw new Error("bad private key")
			},
		)
		parseOpenSSHPrivateKeyMock.mockImplementation(() => null)

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(
			keyAddCommand("alice", { fromString: "invalid" }),
		).rejects.toThrow("exit(1)")
		pubKeySpy.mockRestore()
		privKeySpy.mockRestore()
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("supports --from-string private keys", async () => {
		const { privateKey } = crypto.generateKeyPairSync("ed25519")
		const privatePem = privateKey
			.export({ type: "pkcs8", format: "pem" })
			.toString("utf-8")

		const originalCreatePublicKey = crypto.createPublicKey.bind(crypto)
		let call = 0
		const pubKeySpy = spyOn(crypto, "createPublicKey").mockImplementation(
			(input: unknown) => {
				call++
				if (call === 1) throw new Error("not a public pem")
				return originalCreatePublicKey(input as crypto.KeyObject)
			},
		)

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand("alice", { fromString: privatePem })

		expect(writes.size).toBe(1)
		pubKeySpy.mockRestore()
		logSpy.mockRestore()
	})

	test("supports a discovered --from-private-key candidate", async () => {
		const selected = makeKeyCandidate("GitHub")
		chooseKeyCandidatePromptMock.mockImplementation(async () => selected)
		const logSpy = spyOn(console, "log").mockImplementation(() => {})

		await keyAddCommand("alice", {
			fromPrivateKey: "1password:account:vault:item",
		})

		expect(chooseKeyCandidatePromptMock).toHaveBeenCalledWith(
			"Which SSH key do you want to add?",
			{
				nonInteractiveHint: "--from-private-key <name>",
				preferredKeyName: "1password:account:vault:item",
			},
		)
		expect(writes.has(path.join(CWD, ".dotenc", "alice.pub"))).toBe(true)
		logSpy.mockRestore()
	})

	test("interactive paste accepts an OpenSSH public key with a comment", async () => {
		const { publicKey } = crypto.generateKeyPairSync("ed25519")
		const raw = Buffer.from(
			publicKey.export({ format: "jwk" }).x ?? "",
			"base64url",
		)
		const wire = Buffer.concat([
			Buffer.from("0000000b7373682d6564323535313900000020", "hex"),
			raw,
		])
		inputKeyPromptMock.mockResolvedValue(
			`ssh-ed25519 ${wire.toString("base64")} alice@example.test`,
		)
		await keyAddCommand("alice")
		expect(writes.get(path.join(CWD, ".dotenc", "alice.pub"))).toBe(
			publicKey.export({ type: "spki", format: "pem" }).toString(),
		)
	})

	test("rejects malformed OpenSSH public input before writing an alias", async () => {
		using error = spyOn(console, "error").mockImplementation(() => {})
		using _exit = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(
			keyAddCommand("alice", { fromString: "ssh-ed25519 invalid" }),
		).rejects.toThrow("exit(1)")
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining("Invalid OpenSSH public key"),
		)
		expect(writes.size).toBe(0)
	})

	test("rejects an encrypted PEM with an incorrect passphrase", async () => {
		const { privateKey } = crypto.generateKeyPairSync("ed25519")
		const pem = privateKey
			.export({
				type: "pkcs8",
				format: "pem",
				cipher: "aes-256-cbc",
				passphrase: "fixture-passphrase",
			})
			.toString()
		isPassphraseProtectedMock.mockReturnValue(true)
		process.env.DOTENC_PRIVATE_KEY_PASSPHRASE = "incorrect"
		using error = spyOn(console, "error").mockImplementation(() => {})
		using _exit = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(keyAddCommand("alice", { fromString: pem })).rejects.toThrow(
			"exit(1)",
		)
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining("Failed to decrypt"),
		)
		expect(writes.size).toBe(0)
	})

	test("rejects encrypted public PEM before native parsing from a file", async () => {
		const keyFile = "/tmp/encrypted-public.pem"
		const crafted =
			"-----BEGIN X509 CERTIFICATE-----\nProc-Type:4,ENCRYPTED\nDEK-Info: AES-128-CBC,00000000000000000000000000000000\n\nAQ==\n-----END X509 CERTIFICATE-----"
		existingSyncSetup([path.join(CWD, ".dotenc"), keyFile])
		readableFiles.set(keyFile, crafted)
		using error = spyOn(console, "error").mockImplementation(() => {})
		using exit = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})
		using createPublicKey = spyOn(crypto, "createPublicKey")
		await expect(keyAddCommand("alice", { fromFile: keyFile })).rejects.toThrow(
			"exit(1)",
		)
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining("Encrypted public PEM headers"),
		)
		expect(createPublicKey).not.toHaveBeenCalled()
		expect(writes.size).toBe(0)
		void exit
	})

	test("rejects a NUL PEM label from a file before native parsing", async () => {
		const keyFile = "/tmp/nul-public.pem"
		const crafted =
			"-----BEGIN CERTIFICATE\0-----\nProc-Type:4,ENCRYPTED\nDEK-Info: AES-128-CBC,00000000000000000000000000000000\n\nAQ==\n-----END CERTIFICATE-----"
		existingSyncSetup([path.join(CWD, ".dotenc"), keyFile])
		readableFiles.set(keyFile, crafted)
		using error = spyOn(console, "error").mockImplementation(() => {})
		using _exit = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})
		using createPublicKey = spyOn(crypto, "createPublicKey")
		await expect(keyAddCommand("alice", { fromFile: keyFile })).rejects.toThrow(
			"exit(1)",
		)
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining("NUL bytes are unsupported"),
		)
		expect(createPublicKey).not.toHaveBeenCalled()
		expect(writes.size).toBe(0)
	})

	test("rejects a NUL PEM label before native parsing when pasted", async () => {
		inputKeyPromptMock.mockResolvedValue(
			"-----BEGIN CERTIFICATE\0-----\nProc-Type:4,ENCRYPTED\n\nAQ==\n-----END CERTIFICATE-----",
		)
		using error = spyOn(console, "error").mockImplementation(() => {})
		using exit = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})
		using createPublicKey = spyOn(crypto, "createPublicKey")
		await expect(keyAddCommand("alice")).rejects.toThrow("exit(1)")
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining("NUL bytes are unsupported"),
		)
		expect(createPublicKey).not.toHaveBeenCalled()
		expect(writes.size).toBe(0)
		void exit
	})

	test("interactive paste rejects unrecognized content", async () => {
		inputKeyPromptMock.mockResolvedValue("invalid public key")
		using error = spyOn(console, "error").mockImplementation(() => {})
		using _exit = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(keyAddCommand("alice")).rejects.toThrow("exit(1)")
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining("Invalid public key format"),
		)
		expect(writes.size).toBe(0)
	})

	test("interactive paste mode rejects empty input", async () => {
		promptSelectMock.mockImplementation(async () => "paste")
		inputKeyPromptMock.mockImplementation(async () => "")

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(keyAddCommand(undefined, undefined)).rejects.toThrow("exit(1)")
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("interactive choose mode handles prompt errors", async () => {
		promptSelectMock.mockImplementation(async () => "choose")
		chooseKeyCandidatePromptMock.mockImplementation(async () => {
			throw new Error("No private keys found")
		})

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(keyAddCommand(undefined, undefined)).rejects.toThrow("exit(1)")
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("interactive choose mode uses selected key name when CLI name is missing", async () => {
		promptSelectMock.mockImplementation(async () => "choose")
		chooseKeyCandidatePromptMock.mockImplementation(async () =>
			makeKeyCandidate("selected_name"),
		)

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand(undefined, undefined)

		expect(writes.has(path.join(CWD, ".dotenc", "selected_name.pub"))).toBe(
			true,
		)
		logSpy.mockRestore()
	})

	test("prompts for a project key name when a 1Password title is selected", async () => {
		promptSelectMock.mockImplementation(async () => "choose")
		chooseKeyCandidatePromptMock.mockImplementation(async () =>
			makeKeyCandidate("MacBook Pro", "1password"),
		)
		inputNamePromptMock.mockImplementation(async () => "macbook-pro")

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand(undefined, undefined)

		expect(inputNamePromptMock).toHaveBeenCalledWith(
			"What name do you want to give to the new public key?",
			"MacBook Pro",
		)
		expect(writes.has(path.join(CWD, ".dotenc", "macbook-pro.pub"))).toBe(true)
		logSpy.mockRestore()
	})

	test("rejects when public key validation fails", async () => {
		validatePublicKeyMock.mockImplementation(() => ({
			valid: false,
			reason: "Invalid key: RSA key is too weak",
		}))

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(
			keyAddCommand("alice", { fromString: "anything" }),
		).rejects.toThrow("exit(1)")
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("rejects invalid normalized key names", async () => {
		validateKeyNameMock.mockImplementation(() => ({
			valid: false,
			reason: "invalid key name",
		}))

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(
			keyAddCommand("invalid/../name", { fromString: "anything" }),
		).rejects.toThrow("exit(1)")
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("creates .dotenc directory when absent", async () => {
		existingSyncSetup([SSH_KEY_PATH])

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand("alice", { fromSsh: "~/.ssh/id_ed25519" })

		expect(createdDirs.has(path.join(CWD, ".dotenc"))).toBe(true)
		logSpy.mockRestore()
	})

	test("rejects duplicate key names", async () => {
		const duplicatePath = path.join(CWD, ".dotenc", "alice.pub")
		const eexistError = Object.assign(new Error("EEXIST"), { code: "EEXIST" })

		writeFileMock.mockImplementation(async (p, _data, _opts) => {
			if (String(p) === duplicatePath) throw eexistError
		})

		const errSpy = spyOn(console, "error").mockImplementation(() => {})
		const exitSpy = spyOn(process, "exit").mockImplementation((code): never => {
			throw new Error(`exit(${code})`)
		})

		await expect(
			keyAddCommand("alice", { fromString: "anything" }),
		).rejects.toThrow("exit(1)")
		errSpy.mockRestore()
		exitSpy.mockRestore()
	})

	test("writes to projectRoot .dotenc when cwd is a subdir", async () => {
		const projectRoot = "/workspace"
		const subdir = path.join(projectRoot, "packages", "web")

		const cwdSpy = spyOn(process, "cwd").mockReturnValue(subdir)
		resolveProjectRootMock.mockImplementation(() => projectRoot)

		const logSpy = spyOn(console, "log").mockImplementation(() => {})
		await keyAddCommand("alice", { fromSsh: "~/.ssh/id_ed25519" })

		// Key should be written to projectRoot/.dotenc, not subdir/.dotenc
		expect(writes.has(path.join(projectRoot, ".dotenc", "alice.pub"))).toBe(
			true,
		)
		cwdSpy.mockRestore()
		logSpy.mockRestore()
	})
})

// Helper to set up existsSyncMock with specific paths
function existingSyncSetup(paths: string[]) {
	const pathSet = new Set(paths)
	existsSyncMock.mockImplementation((p) => pathSet.has(String(p)))
}
