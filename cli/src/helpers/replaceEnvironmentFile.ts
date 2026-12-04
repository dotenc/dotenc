import { createHash } from "node:crypto"
import { constants } from "node:fs"
import fs from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import type { Environment } from "../schemas/environment"
import { getEnvironmentByPath } from "./getEnvironmentByPath"

/** The exclusively created staging file also serializes competing dotenc saves. */
export const replaceEnvironmentFile = async (
	path: string,
	content: string,
	expected: Environment,
) => {
	// Bound the staging filename even for maximum-length environment names.
	const nameHash = createHash("sha256")
		.update(basename(path).toLowerCase())
		.digest("hex")
	const stage = join(dirname(path), `.dotenc-save-${nameHash}.lock`)
	await fs.access(path, constants.W_OK)
	const handle = await fs
		.open(stage, "wx", 0o600)
		.catch((error: NodeJS.ErrnoException) => {
			if (error.code === "EEXIST") {
				throw new Error(
					`Another save holds ${stage}. If a previous save was interrupted, remove the lock after confirming no writer is active.`,
				)
			}
			throw error
		})
	let published = false
	try {
		try {
			await handle.writeFile(content, "utf8")
			const mode = (await fs.lstat(path)).mode & 0o777
			await handle.chmod(mode)
			await handle.sync()
		} finally {
			await handle.close()
		}
		if (!isDeepStrictEqual(await getEnvironmentByPath(path), expected)) {
			throw new Error(
				"Environment changed during the operation. Reopen it and retry.",
			)
		}
		await fs.rename(stage, path)
		published = true
	} finally {
		if (!published) await fs.unlink(stage)
	}
}
