import chalk from "chalk"
import { box } from "consola/utils"
import pkg from "../../package.json"
import { logger } from "../ui/logger"
import { isInteractive } from "../ui/tty"
import {
	getHomeConfig,
	HomeConfigUnavailableError,
	setHomeConfig,
} from "./homeConfig"
import {
	detectInstallMethod,
	fetchLatestVersion,
	getOpenSslUpdateWarning,
	type InstallMethod,
	isSystemInstallMethod,
	isVersionNewer,
} from "./update"

type HomeConfig = Awaited<ReturnType<typeof getHomeConfig>>

type UpdateNotifierDeps = {
	isInteractive: typeof isInteractive
	now: () => number
	getHomeConfig: typeof getHomeConfig
	setHomeConfig: typeof setHomeConfig
	fetchLatestVersion: typeof fetchLatestVersion
	currentVersion: string
	log: (message: string) => void
	args: string[]
	runtimeVersions: { bun?: string; openssl?: string }
	detectInstallMethod: () => InstallMethod
}

const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
const UPDATE_BOX_TITLE = "UPDATE AVAILABLE"

export const formatUpdateNotice = (
	currentVersion: string,
	latestVersion: string,
): string =>
	box(
		[
			`Update available: ${chalk.gray(currentVersion)} -> ${chalk.cyan(latestVersion)}`,
			"",
			`Run ${chalk.gray("dotenc update")} to update`,
		].join("\n"),
		{
			title: UPDATE_BOX_TITLE,
			style: {
				borderColor: "yellow",
				padding: 2,
				marginTop: 0,
				marginBottom: 0,
				marginLeft: 0,
			},
		},
	)

const defaultDeps: UpdateNotifierDeps = {
	isInteractive,
	now: Date.now,
	getHomeConfig,
	setHomeConfig,
	fetchLatestVersion,
	currentVersion: pkg.version,
	log: (message) => logger.log(message),
	args: process.argv.slice(2),
	runtimeVersions: process.versions,
	detectInstallMethod,
}

const shouldCheckForUpdate = (args: string[]): boolean => args[0] === "dev"

const persistUpdateState = async (
	config: HomeConfig,
	updateState: NonNullable<HomeConfig["update"]>,
	deps: UpdateNotifierDeps,
	configReadSucceeded: boolean,
) => {
	if (!configReadSucceeded) return false
	try {
		await deps.setHomeConfig({
			...config,
			update: updateState,
		})
		return true
	} catch {
		// Never fail command execution because of update-check persistence.
		return false
	}
}

export const maybeNotifyAboutUpdate = async (
	depsOverrides: Partial<UpdateNotifierDeps> = {},
) => {
	const deps: UpdateNotifierDeps = {
		...defaultDeps,
		...depsOverrides,
	}

	if (!shouldCheckForUpdate(deps.args) || !deps.isInteractive()) {
		return
	}

	const installMethod = deps.detectInstallMethod()
	if (isSystemInstallMethod(installMethod)) {
		return
	}

	let config: HomeConfig = {}
	let configReadSucceeded = false
	try {
		config = await deps.getHomeConfig()
		configReadSucceeded = true
	} catch (error) {
		// Without persistence, every dev invocation would fetch and show the same
		// notice again. Skip the check when home configuration deliberately fails
		// closed, while retaining the existing fallback for transient read errors.
		if (error instanceof HomeConfigUnavailableError) return
		config = {}
	}

	let updateState = config.update ?? {}
	if (installMethod === "npm") {
		const notice = getOpenSslUpdateWarning(deps.runtimeVersions)
		if (
			notice &&
			updateState.notifiedOpenSslVersion !== deps.runtimeVersions.openssl
		) {
			const nextUpdateState = {
				...updateState,
				notifiedOpenSslVersion: deps.runtimeVersions.openssl,
			}
			if (
				await persistUpdateState(
					config,
					nextUpdateState,
					deps,
					configReadSucceeded,
				)
			) {
				updateState = nextUpdateState
				deps.log(notice)
			}
		}
	}
	const now = deps.now()
	const lastCheckedAt = Date.parse(updateState.lastCheckedAt ?? "")
	const cacheAge = now - lastCheckedAt
	const cacheIsFresh = cacheAge >= 0 && cacheAge < UPDATE_CHECK_INTERVAL_MS
	let stateChanged = false
	if (!cacheIsFresh) {
		updateState = {
			...updateState,
			lastCheckedAt: new Date(now).toISOString(),
			latestVersion: await deps.fetchLatestVersion(),
		}
		stateChanged = true
	}

	const latestVersion = updateState.latestVersion
	if (
		latestVersion &&
		isVersionNewer(latestVersion, deps.currentVersion) &&
		updateState.notifiedVersion !== latestVersion
	) {
		deps.log(formatUpdateNotice(deps.currentVersion, latestVersion))
		updateState = { ...updateState, notifiedVersion: latestVersion }
		stateChanged = true
	}

	if (stateChanged) {
		await persistUpdateState(config, updateState, deps, configReadSucceeded)
	}
}
