import { z } from "zod"

export const readableFormatListSchema = z
	.array(z.int().positive())
	.min(1)
	.max(256)
export const stableReleaseVersionSchema = z
	.string()
	.max(64)
	.regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)

export const registryReleaseSchema = z.object({
	version: stableReleaseVersionSchema,
	dotenc: z
		.object({ environmentFormats: readableFormatListSchema })
		.optional()
		.catch(undefined),
})

export type CliRelease = {
	version: string
	environmentFormats?: number[]
}
