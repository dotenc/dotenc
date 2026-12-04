import { expect, test } from "bun:test"
import { CLI_RELEASE_ASSETS } from "../../scripts/check-cli-release"
import { selectStableDocs } from "../scripts/stable-release"

const first = "a".repeat(40)
const second = "b".repeat(40)
const correction = "c".repeat(40)
const assets = CLI_RELEASE_ASSETS.map((name) => ({
	name,
	state: "uploaded",
	size: 10,
}))
const released = (tag: string) => ({
	tag_name: tag,
	assets,
	draft: false,
	prerelease: false,
})
const head = (tag: string) => (tag === "v1.0.0" ? first : second)

test("an npm bump alone keeps the existing docs pin, including corrections", async () => {
	const result = await selectStableDocs(
		"1.1.0",
		["v1.0.0", "v1.1.0"],
		async (tag) => (tag === "v1.0.0" ? released(tag) : undefined),
		async (version) => head(`v${version}`),
		head,
		{ "1.0.0": correction },
	)
	expect(result).toEqual({ version: "1.0.0", cli: first, docs: correction })
})

test("a GitHub release ahead of npm and a beta tag cannot advance stable docs", async () => {
	const result = await selectStableDocs(
		"1.0.0",
		["v1.1.0-beta.1", "v1.1.0", "v1.0.0"],
		async (tag) => released(tag),
		async () => first,
		head,
		{},
	)
	expect(result).toEqual({ version: "1.0.0", cli: first, docs: first })
})

test("an incomplete binary upload keeps the last complete release", async () => {
	const result = await selectStableDocs(
		"1.1.0",
		["v1.0.0", "v1.1.0"],
		async (tag) =>
			tag === "v1.1.0"
				? { ...released(tag), assets: assets.slice(1) }
				: released(tag),
		async () => first,
		head,
		{},
	)
	expect(result.cli).toBe(first)
})

test("both publishers must identify the same commit before promotion", async () => {
	const select = (npmHead: string) =>
		selectStableDocs(
			"1.1.0",
			["v1.0.0", "v1.1.0"],
			async (tag) => released(tag),
			async () => npmHead,
			head,
			{ "1.0.0": correction },
		)
	expect(await select(second)).toEqual({
		version: "1.1.0",
		cli: second,
		docs: second,
	})
	expect(await select(first).catch((error: Error) => error.message)).toContain(
		"npm gitHead disagrees",
	)
})
