import { version as cliVersion, dotenc } from "../../package.json"
import type { CliRelease } from "../schemas/cliRelease"

export const newestReadableFormat = Math.max(...dotenc.environmentFormats)

export class UnsupportedEnvironmentFormatError extends Error {
	constructor(readonly format: number) {
		super(
			`Environment format v${format} is newer than v${newestReadableFormat}, the newest format dotenc CLI ${cliVersion} can read.`,
		)
	}

	describe(release?: CliRelease) {
		if (release?.environmentFormats?.includes(this.format)) {
			return `${this.message} CLI ${release.version} supports v${this.format}. Use that release to open this file.`
		}
		if (release?.environmentFormats) {
			return `${this.message} CLI ${release.version} also does not list support for v${this.format}.`
		}
		return `${this.message} Check the dotenc release notes for a compatible CLI.`
	}
}
