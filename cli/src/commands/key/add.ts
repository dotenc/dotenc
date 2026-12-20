import crypto, { type KeyObject } from "node:crypto"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import chalk from "chalk"
import { hasEncryptedPublicPemHeaders } from "../../helpers/hasEncryptedPublicPemHeaders"
import { isPassphraseProtected } from "../../helpers/isPassphraseProtected"
import { parseOpenSSHPrivateKey } from "../../helpers/parseOpenSSHKey"
import { parseOpenSSHPublicKey } from "../../helpers/parseOpenSSHPublicKey"
import { parsePassphraseProtectedPrivateKey } from "../../helpers/parsePassphraseProtectedPrivateKey"
import { resolveProjectRoot } from "../../helpers/resolveProjectRoot"
import { validateKeyName } from "../../helpers/validateKeyName"
import { validatePublicKey } from "../../helpers/validatePublicKey"
import { chooseKeyCandidatePrompt } from "../../prompts/chooseKeyCandidate"
import { inputKeyPrompt } from "../../prompts/inputKey"
import { inputNamePrompt } from "../../prompts/inputName"
import { promptSelect } from "../../ui/prompts"

type Options = {
	fromSsh?: string
	fromPrivateKey?: string
	fromFile?: string
	fromString?: string
}

// Recognize an OpenSSH public line before looking for private-key markers:
// its trailing comment is arbitrary text.
function openSshPublicInput(content: string): KeyObject | undefined {
	if (!content.trimStart().startsWith("ssh-")) return undefined
	const key = parseOpenSSHPublicKey(content)
	if (!key) {
		console.error(
			"Invalid OpenSSH public key. Provide a single Ed25519 or RSA public key.",
		)
		process.exit(1)
	}
	return key
}

async function importKey(
	content: string,
	invalidFormat: string,
): Promise<KeyObject> {
	if (content.includes("\0")) {
		console.error("NUL bytes are unsupported in key input.")
		process.exit(1)
	}

	const sshPublic = openSshPublicInput(content)
	if (sshPublic) return sshPublic

	if (hasEncryptedPublicPemHeaders(content)) {
		console.error("Encrypted public PEM headers are unsupported.")
		process.exit(1)
	}

	if (isPassphraseProtected(content)) {
		const passphrase = process.env.DOTENC_PRIVATE_KEY_PASSPHRASE
		if (passphrase === undefined) {
			console.error(
				"Error: the provided key is passphrase-protected. Set DOTENC_PRIVATE_KEY_PASSPHRASE to use it, or provide the public key.",
			)
			process.exit(1)
		}
		const key = await parsePassphraseProtectedPrivateKey(
			content,
			passphrase,
		).catch(() => null)
		if (!key) {
			console.error(
				"Failed to decrypt the provided key with DOTENC_PRIVATE_KEY_PASSPHRASE. Please verify the passphrase.",
			)
			process.exit(1)
		}
		return crypto.createPublicKey(key)
	}

	try {
		// Node also derives the public part from an unencrypted PEM private key.
		return crypto.createPublicKey(content)
	} catch (error) {
		try {
			const privateKey =
				parseOpenSSHPrivateKey(content) ?? crypto.createPrivateKey(content)
			return crypto.createPublicKey(privateKey)
		} catch {
			console.error(invalidFormat)
			console.error(
				`Details: ${error instanceof Error ? error.message : error}`,
			)
			process.exit(1)
		}
	}
}

export const keyAddCommand = async (nameArg?: string, options?: Options) => {
	let publicKey: KeyObject | undefined
	let suggestedName: string | undefined

	if (options?.fromSsh) {
		const sshPath = options.fromSsh.startsWith("~")
			? path.join(os.homedir(), options.fromSsh.slice(1))
			: options.fromSsh

		if (!existsSync(sshPath)) {
			console.error(
				`File ${chalk.cyan(sshPath)} does not exist. Please provide a valid SSH key path.`,
			)
			process.exit(1)
		}

		const keyContent = await fs.readFile(sshPath, "utf-8")
		publicKey = await importKey(
			keyContent,
			"Invalid SSH key format. Provide a supported SSH or PEM key.",
		)
	}

	if (options?.fromFile) {
		if (!existsSync(options.fromFile)) {
			console.error(
				`File ${chalk.cyan(options.fromFile)} does not exist. Please provide a valid file path.`,
			)
			process.exit(1)
		}

		const keyContent = await fs.readFile(options.fromFile, "utf-8")
		publicKey = await importKey(
			keyContent,
			"Invalid key format. Provide a supported SSH or PEM key.",
		)
	}

	if (options?.fromString) {
		publicKey = await importKey(
			options.fromString,
			"Invalid key format. Provide a supported SSH or PEM key.",
		)
	}

	if (options?.fromPrivateKey) {
		let selectedKey: Awaited<ReturnType<typeof chooseKeyCandidatePrompt>>
		try {
			selectedKey = await chooseKeyCandidatePrompt(
				"Which SSH key do you want to add?",
				{
					nonInteractiveHint: "--from-private-key <name>",
					preferredKeyName: options.fromPrivateKey,
				},
			)
		} catch (error) {
			console.error(error instanceof Error ? error.message : String(error))
			process.exit(1)
		}

		publicKey = selectedKey.publicKey
		if (!nameArg) {
			if (selectedKey.source === "1password") {
				suggestedName = selectedKey.name
			} else {
				nameArg = selectedKey.name
			}
		}
	}

	if (!publicKey) {
		const mode = await promptSelect<"choose" | "paste">(
			"Would you like to add one of your SSH keys or paste a public key?",
			{
				options: [
					{ label: "Choose or create an SSH key", value: "choose" },
					{ label: "Paste a public key (OpenSSH or PEM)", value: "paste" },
				],
				nonInteractiveError:
					"No key source was provided in non-interactive mode. Use --from-private-key, --from-ssh, --from-file, or --from-string instead.",
			},
		)

		if (mode === "paste") {
			const publicKeyInput = await inputKeyPrompt(
				"Please paste your public key (OpenSSH or PEM):",
			)

			if (!publicKeyInput) {
				console.error("No public key provided. Add operation cancelled.")
				process.exit(1)
			}

			try {
				if (publicKeyInput.includes("\0")) {
					throw new Error("NUL bytes are unsupported in public keys.")
				}
				if (hasEncryptedPublicPemHeaders(publicKeyInput)) {
					throw new Error("Encrypted public PEM headers are unsupported.")
				}
				publicKey =
					openSshPublicInput(publicKeyInput) ??
					crypto.createPublicKey(publicKeyInput)
			} catch (error: unknown) {
				console.error(
					"Invalid public key format. Please provide a supported OpenSSH or PEM public key.",
				)
				console.error(
					`Details: ${error instanceof Error ? error.message : error}`,
				)
				process.exit(1)
			}
		} else {
			let selectedKey: Awaited<ReturnType<typeof chooseKeyCandidatePrompt>>
			try {
				selectedKey = await chooseKeyCandidatePrompt(
					"Which SSH key do you want to add?",
					{
						nonInteractiveHint: "--from-private-key <name>",
					},
				)
			} catch (error) {
				console.error(error instanceof Error ? error.message : String(error))
				process.exit(1)
			}

			publicKey = selectedKey.publicKey
			if (!nameArg) {
				if (selectedKey.source === "1password") {
					suggestedName = selectedKey.name
				} else {
					nameArg = selectedKey.name
				}
			}
		}
	}

	if (!publicKey) {
		console.error(
			"An unexpected error occurred. No public key was inferred from the provided input.",
		)
		process.exit(1)
	}

	const validation = validatePublicKey(publicKey)
	if (!validation.valid) {
		console.error(validation.reason)
		process.exit(1)
	}

	const publicKeyOutput = publicKey.export({
		type: "spki",
		format: "pem",
	})

	let projectRoot: string
	try {
		projectRoot = resolveProjectRoot(process.cwd(), existsSync)
	} catch {
		projectRoot = process.cwd()
	}
	const dotencDir = path.join(projectRoot, ".dotenc")

	if (!existsSync(dotencDir)) {
		await fs.mkdir(dotencDir)
	}

	let name = nameArg
	if (!name) {
		name = await inputNamePrompt(
			"What name do you want to give to the new public key?",
			suggestedName,
		)
	}

	const keyNameValidation = validateKeyName(name)
	if (!keyNameValidation.valid) {
		console.error(`${chalk.red("Error:")} ${keyNameValidation.reason}`)
		process.exit(1)
	}

	const keyOutputPath = path.join(dotencDir, `${name}.pub`)

	try {
		await fs.writeFile(keyOutputPath, publicKeyOutput, {
			encoding: "utf-8",
			flag: "wx",
		})
	} catch (error) {
		if (
			error instanceof Error &&
			(error as NodeJS.ErrnoException).code === "EEXIST"
		) {
			console.error(
				`A public key with name ${chalk.cyan(name)} already exists. Please choose a different name.`,
			)
			process.exit(1)
		}
		throw error
	}
	console.log(`\nPublic key ${chalk.cyan(name)} added successfully!`)
}
