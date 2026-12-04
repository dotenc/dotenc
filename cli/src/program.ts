import { Command, CommanderError, Option } from "commander"
import pkg from "../package.json"
import { grantCommand } from "./commands/auth/grant"
import { authListCommand } from "./commands/auth/list"
import { authPurgeCommand } from "./commands/auth/purge"
import { revokeCommand } from "./commands/auth/revoke"
import { configCommand } from "./commands/config"
import { devCommand } from "./commands/dev"
import {
	createDoctorFailureReport,
	doctorCommand,
	renderDoctorJson,
} from "./commands/doctor"
import {
	artifactDoctorCommand,
	createArtifactDoctorFailureReport,
	renderArtifactDoctorJson,
	reportArtifactDoctorInvocationError,
} from "./commands/doctorArtifacts"
import {
	_resolvePublicKeySelectionForCreate,
	createCommand,
} from "./commands/env/create"
import { decryptCommand } from "./commands/env/decrypt"
import { envDeleteCommand } from "./commands/env/delete"
import { editCommand } from "./commands/env/edit"
import { encryptCommand } from "./commands/env/encrypt"
import { envListCommand } from "./commands/env/list"
import { reidentifyCommand } from "./commands/env/reidentify"
import { envRenameCommand } from "./commands/env/rename"
import { rotateCommand } from "./commands/env/rotate"

import { initCommand } from "./commands/init"
import { keyAddCommand } from "./commands/key/add"
import { keyListCommand } from "./commands/key/list"
import { keyRemoveCommand } from "./commands/key/remove"
import { mockUpdateCommand } from "./commands/mockupdate"
import { runCommand } from "./commands/run"
import { textconvCommand } from "./commands/textconv"
import { installAgentSkillCommand } from "./commands/tools/install-agent-skill"
import { installGithubDiffsCommand } from "./commands/tools/install-github-diffs"
import { installVscodeExtensionCommand } from "./commands/tools/install-vscode-extension"
import { updateCommand } from "./commands/update"
import { whoamiCommand } from "./commands/whoami"
import { maybeNotifyAboutUpdate } from "./helpers/updateNotifier"
import { getErrorMessage } from "./ui/errors"
import { logger } from "./ui/logger"

const program = new Command()
const collectValues = (value: string, previous: string[] = []) => [
	...previous,
	value,
]

program.name("dotenc").description(pkg.description).version(pkg.version)
program.enablePositionalOptions()

program
	.command("init")
	.addOption(new Option("-n, --name <name>", "your username for the project"))
	.addOption(
		new Option(
			"-k, --private-key <name-or-selector>",
			"the local or 1Password SSH key to use for dotenc",
		),
	)
	.description("initialize a dotenc project or configure an existing clone")
	.action(initCommand)

const env = program.command("env").description("manage environments")

env
	.command("create")
	.argument("[environment]", "the name of the new environment")
	.argument(
		"[publicKey]",
		"the name of the public key to grant access to the environment",
	)
	.addOption(
		new Option(
			"-k, --public-key <name>",
			"grant access to a public key (repeatable)",
		).argParser(collectValues),
	)
	.description("create a new environment")
	.action((env, pubKey, options) =>
		createCommand(
			env,
			_resolvePublicKeySelectionForCreate(pubKey, options.publicKey),
		),
	)

env
	.command("edit")
	.argument("[environment]", "the environment to edit")
	.description("edit an environment")
	.action((env) => editCommand(env))

env
	.command("decrypt", { hidden: true })
	.argument("<environment>", "the environment to decrypt")
	.addOption(new Option("--json", "output machine-readable JSON"))
	.description("decrypt an environment and print plaintext to stdout")
	.action(decryptCommand)

env
	.command("encrypt", { hidden: true })
	.argument("<environment>", "the environment to encrypt")
	.addOption(new Option("--stdin", "read plaintext content from stdin"))
	.addOption(new Option("--json", "output machine-readable JSON"))
	.description("encrypt plaintext content and write it to an environment file")
	.action(encryptCommand)

env
	.command("rotate")
	.argument("[environment]", "the environment to rotate the data key for")
	.addOption(
		new Option(
			"--all",
			"rotate all environments recursively from project root",
		),
	)
	.addOption(
		new Option("--yes", "skip confirmation prompt (only applies with --all)"),
	)
	.description(
		"rotate the data key for an environment, or all environments with --all",
	)
	.action((env, options) =>
		rotateCommand(env, options.all ?? false, options.yes ?? false),
	)

env
	.command("reidentify")
	.argument("<environment>", "the copy to assign a new ID")
	.description(
		"assign a fresh UUID to a v3 environment while preserving its contents and recipients",
	)
	.action(reidentifyCommand)

env
	.command("rename")
	.argument("<source>", "the current environment name")
	.argument("<destination>", "the new environment name")
	.addOption(
		new Option(
			"--all-layers",
			"rename exact matching layers from the project root to the current directory",
		),
	)
	.addOption(new Option("--yes", "skip confirmation prompt"))
	.description(
		"rename an encrypted environment without changing its recipients",
	)
	.action((source, destination, options) =>
		envRenameCommand(source, destination, options),
	)

env
	.command("delete")
	.argument("[environment]", "the environment to delete")
	.addOption(new Option("--yes", "skip confirmation prompt"))
	.description("delete an environment file")
	.action((environment, options) =>
		envDeleteCommand(environment, options.yes ?? false),
	)

env
	.command("list")
	.addOption(
		new Option(
			"--all",
			"recursively list all environments from the project root",
		),
	)
	.addOption(new Option("--json", "output as JSON array"))
	.description("list environments in the current directory")
	.action((options) => envListCommand(options))

const auth = program.command("auth").description("manage environment access")

auth
	.command("grant")
	.argument("[environment]", "the environment to grant access to")
	.argument(
		"[publicKey]",
		"the name of the public key to grant access to the environment",
	)
	.description("grant access to an environment")
	.action(grantCommand)

auth
	.command("revoke")
	.argument("[environment]", "the environment to revoke access from")
	.argument(
		"[publicKey]",
		"the name of the public key to revoke access from the environment",
	)
	.description("revoke access from an environment")
	.action(revokeCommand)

auth
	.command("list")
	.argument("[environment]", "the environment to list access for")
	.description("list keys with access to an environment")
	.action(authListCommand)

auth
	.command("purge")
	.argument("<publicKey>", "the name of the public key to fully offboard")
	.addOption(new Option("--yes", "skip confirmation prompt"))
	.description("revoke and rotate all environments for a key, then remove it")
	.action((publicKey, options) =>
		authPurgeCommand(publicKey, options.yes ?? false),
	)

program
	.command("run")
	.argument("<command>", "the command to run")
	.argument("[args...]", "the arguments to pass to the command")
	.addOption(
		new Option(
			"-e, --env <env1>[,env2[,...]]",
			"the environments to run the command in",
		),
	)
	.addOption(
		new Option("--strict", "fail if any selected environment fails to load"),
	)
	.addOption(
		new Option(
			"--local-only",
			"load only from the current directory, skip ancestor dirs",
		),
	)
	.addOption(
		new Option(
			"--allow-process-env <name>",
			"allow one unsafe process-control variable (repeatable)",
		).argParser(collectValues),
	)
	.passThroughOptions()
	.description("run a command in an environment")
	.action(runCommand)

program
	.command("dev")
	.argument("<command>", "the command to run")
	.argument("[args...]", "the arguments to pass to the command")
	.addOption(
		new Option(
			"--local-only",
			"load only from the current directory, skip ancestor dirs",
		),
	)
	.addOption(
		new Option("--profile <name>", "the personal.<name> profile to use"),
	)
	.addOption(
		new Option("--strict", "fail if the personal environment cannot be loaded"),
	)
	.addOption(
		new Option(
			"--allow-process-env <name>",
			"allow one unsafe process-control variable (repeatable)",
		).argParser(collectValues),
	)
	.passThroughOptions()
	.description("run with development and an accessible personal.* environment")
	.hook("preAction", async () => {
		await maybeNotifyAboutUpdate()
	})
	.action((command, args, options) => devCommand(command, args, options))

const withDoctorOptions = (command: Command) =>
	command
		.exitOverride()
		.addOption(
			new Option(
				"--profile <name>",
				"select the personal.<name> profile suffix",
			).conflicts("all"),
		)
		.addOption(
			new Option(
				"--local-only",
				"include only the current directory",
			).conflicts("all"),
		)
		.addOption(
			new Option(
				"--all",
				"include files recursively from the project root",
			).conflicts(["localOnly", "profile"]),
		)
		.addOption(new Option("--json", "output versioned machine-readable JSON"))
		.addOption(new Option("--strict", "treat diagnostic warnings as failures"))

const doctor = withDoctorOptions(program.command("doctor"))
	.description("diagnose local dotenc state")
	.action((options) => doctorCommand(options))

const doctorMigrate = withDoctorOptions(doctor.command("migrate"))
	.description("upgrade legacy environment files in scope to v3")
	.action((options) =>
		doctorCommand({ ...doctor.opts(), ...options }, "doctor migrate"),
	)

const doctorArtifacts = doctor
	.command("artifacts")
	.exitOverride()
	.argument("<directory>", "the build or publish directory to scan")
	.addOption(
		new Option(
			"--secret-name <name>",
			"scan for one environment value and its name (repeatable)",
		).argParser(collectValues),
	)
	.addOption(new Option("--json", "output versioned machine-readable JSON"))
	.addOption(new Option("--strict", "treat diagnostic warnings as failures"))
	.description("scan deployment artifacts for high-confidence secret leaks")
	.action((directory, options) => {
		const parentOptions = doctor.opts()
		const commandOptions = {
			...(options.secretName
				? { secretNames: options.secretName as string[] }
				: {}),
			json:
				options.json === true ||
				parentOptions.json === true ||
				doctorJsonRequested,
			strict: options.strict === true || parentOptions.strict === true,
		}
		if (
			parentOptions.profile !== undefined ||
			parentOptions.localOnly === true ||
			parentOptions.all === true
		) {
			reportArtifactDoctorInvocationError(
				commandOptions,
				"Artifact scans cannot be combined with profile or repository-scope doctor options.",
			)
			return
		}
		return artifactDoctorCommand(directory, commandOptions)
	})

const doctorJsonRequested =
	process.argv[2] === "doctor" && process.argv.slice(3).includes("--json")
const doctorSubcommand = (() => {
	if (process.argv[2] !== "doctor") return
	const args = process.argv.slice(3)
	for (let index = 0; index < args.length; index += 1) {
		const argument = args[index]
		if (argument === "--profile") {
			index += 1
			continue
		}
		// Keep parse errors in the requested subcommand’s report format.
		if (argument?.startsWith("-")) continue
		return argument === "artifacts" || argument === "migrate"
			? argument
			: undefined
	}
})()
if (doctorJsonRequested || doctorSubcommand === "artifacts") {
	doctor.configureOutput({ writeErr: () => {} })
	doctorMigrate.configureOutput({ writeErr: () => {} })
	doctorArtifacts.configureOutput({ writeErr: () => {} })
}

const key = program.command("key").description("manage keys")

key
	.command("add")
	.argument("[name]", "the name of the public key in the project")
	.addOption(
		new Option(
			"--from-ssh <path>",
			"import an SSH public key or derive it from a private key",
		),
	)
	.addOption(
		new Option(
			"--from-private-key <name-or-selector>",
			"add a public key from a local or 1Password SSH key",
		),
	)
	.addOption(
		new Option("-f, --from-file <file>", "import an OpenSSH or PEM key file"),
	)
	.addOption(
		new Option(
			"-s, --from-string <string>",
			"import an OpenSSH or PEM key from a string",
		),
	)
	.description("add a public key to the project")
	.action(keyAddCommand)

key
	.command("list")
	.description("list all public keys in the project")
	.action(keyListCommand)

key
	.command("remove")
	.argument("[name]", "the name of the public key to remove")
	.addOption(new Option("--yes", "skip confirmation prompt"))
	.description("remove a public key from the project")
	.action((name, options) => keyRemoveCommand(name, options.yes ?? false))

const tools = program
	.command("tools")
	.description("install project integrations")

tools
	.command("install-agent-skill")
	.addOption(
		new Option("--scope <scope>", "install scope").choices(["local", "global"]),
	)
	.addOption(
		new Option("--force", "run bun x skills in non-interactive mode (-y)"),
	)
	.description("install the agent skill for this project (requires Bun)")
	.action(installAgentSkillCommand)

tools
	.command("install-github-diffs")
	.addOption(
		new Option(
			"-e, --environment <path>",
			"grant an encrypted environment by repository-relative path (repeatable)",
		).argParser(collectValues),
	)
	.addOption(
		new Option(
			"--all",
			"grant every tracked environment in this dotenc project",
		),
	)
	.addOption(
		new Option(
			"--repo <owner/repository>",
			"assert the target GitHub repository",
		),
	)
	.addOption(
		new Option(
			"--action-ref <commit-sha>",
			"reviewed 40-character commit SHA for the trusted action",
		),
	)
	.addOption(
		new Option("--key-name <name>", "dedicated public-key name").default(
			"github-diff",
		),
	)
	.addOption(
		new Option(
			"--allow-fork",
			"acknowledge that secrets apply to pull requests targeting this fork",
		),
	)
	.addOption(new Option("--yes", "confirm installation without prompting"))
	.description("install hardened, redacted GitHub pull-request diffs")
	.action(installGithubDiffsCommand)

tools
	.command("install-vscode-extension")
	.addOption(
		new Option(
			"--open",
			"open the extension page when a single editor is detected",
		),
	)
	.addOption(
		new Option(
			"--manual",
			"print the install URL instead of opening it automatically",
		),
	)
	.description(
		"add dotenc to VS Code / Cursor / Windsurf extension recommendations",
	)
	.action(installVscodeExtensionCommand)

program
	.command("textconv", { hidden: true })
	.argument("<filepath>", "path to the encrypted environment file")
	.description("decrypt an environment file for git diff")
	.action(textconvCommand)

program
	.command("update")
	.description("update dotenc based on your installation method")
	.action(updateCommand)

program
	.command("mockupdate", { hidden: true })
	.argument("[currentVersion]", "mock current version for preview")
	.argument("[latestVersion]", "mock latest version for preview")
	.description("print a mock update notification (hidden)")
	.action(mockUpdateCommand)

program
	.command("whoami")
	.description("show your identity in this project")
	.action(whoamiCommand)

program
	.command("config")
	.argument("<key>", "the key to get or set")
	.argument("[value]", "the value to set the key to")
	.addOption(new Option("-r, --remove", "remove a configuration key"))
	.description("manage global configuration")
	.action(configCommand)

try {
	await program.parseAsync()
} catch (error) {
	if (error instanceof CommanderError) {
		if (error.exitCode === 0) process.exit(0)
		if (process.argv[2] === "doctor") {
			if (doctorJsonRequested) {
				if (doctorSubcommand === "artifacts") {
					console.log(
						renderArtifactDoctorJson(
							createArtifactDoctorFailureReport(
								{ json: true },
								"invocation.invalid",
							),
						),
					)
				} else {
					const doctorArgs = process.argv.slice(3)
					const profileIndex = doctorArgs.indexOf("--profile")
					const profile =
						profileIndex === -1 ? undefined : doctorArgs[profileIndex + 1]
					console.log(
						renderDoctorJson(
							createDoctorFailureReport(
								{
									all: doctorArgs.includes("--all"),
									localOnly: doctorArgs.includes("--local-only"),
									...(profile ? { profile } : {}),
									json: true,
								},
								"invocation.invalid",
								doctorSubcommand === "migrate" ? "doctor migrate" : "doctor",
							),
						),
					)
				}
			} else if (doctorSubcommand === "artifacts") {
				reportArtifactDoctorInvocationError(
					{},
					"The artifact doctor invocation is invalid. Use doctor artifacts --help for usage.",
				)
			}
			process.exit(2)
		}
	}
	if (error instanceof Error && error.name === "ExitPromptError") {
		process.exit(0)
	}

	logger.error(getErrorMessage(error))
	process.exit(1)
}
