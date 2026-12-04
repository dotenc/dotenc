import { execFileSync } from "node:child_process"
import { appendFileSync } from "node:fs"
import { CLI_RELEASE_ASSETS } from "../../scripts/check-cli-release"
import overrides from "../release-overrides.json"

const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const commit = /^[a-f0-9]{40}$/

type Release = {
	tag_name: string
	draft: boolean
	prerelease: boolean
	assets: { name: string; state: string; size: number }[]
}

export async function selectStableDocs(
	latest: string,
	tags: string[],
	getRelease: (tag: string) => Promise<Release | undefined>,
	getNpmHead: (version: string) => Promise<string | undefined>,
	tagCommit: (tag: string) => string,
	docsPins: Record<string, string>,
) {
	if (!stableVersion.test(latest)) throw new Error("Invalid npm stable version")
	const versions = tags
		.filter((tag) => tag.startsWith("v"))
		.map((tag) => tag.slice(1))
		.filter((v) => stableVersion.test(v) && Bun.semver.order(v, latest) <= 0)
		.sort((a, b) => Bun.semver.order(b, a))
	for (const version of versions) {
		const tag = `v${version}`
		const release = await getRelease(tag)
		if (!release || release.draft || release.prerelease) continue
		if (release.tag_name !== tag) throw new Error("Unexpected GitHub release")
		const uploaded = new Set(
			release.assets
				.filter((a) => a.state === "uploaded" && a.size > 0)
				.map((a) => a.name),
		)
		if (!CLI_RELEASE_ASSETS.every((name) => uploaded.has(name))) continue

		const cli = await getNpmHead(version)
		if (cli === undefined) continue
		if (!commit.test(cli) || cli !== tagCommit(tag))
			throw new Error(`npm gitHead disagrees with ${tag}`)
		const docs = docsPins[version] ?? cli
		if (!commit.test(docs)) throw new Error(`Invalid docs commit for ${tag}`)
		return { version, cli, docs }
	}
	throw new Error("No stable CLI published on both npm and GitHub")
}

async function json(url: string, headers?: Record<string, string>) {
	const response = await fetch(url, {
		headers,
		signal: AbortSignal.timeout(30_000),
	})
	if (response.status === 404) return undefined
	if (!response.ok)
		throw new Error(`Could not read ${url}: HTTP ${response.status}`)
	return response.json()
}

if (import.meta.main) {
	const registry = "https://registry.npmjs.org/@dotenc%2fcli"
	const latest = await json(`${registry}/latest`)
	const git = (...args: string[]) =>
		execFileSync("git", args, { encoding: "utf8" }).trim()
	const headers: Record<string, string> = {}
	if (process.env.GH_TOKEN)
		headers.Authorization = `Bearer ${process.env.GH_TOKEN}`
	const selected = await selectStableDocs(
		latest?.version,
		git("tag", "--list", "v*").split("\n"),
		(tag) =>
			json(
				`https://api.github.com/repos/dotenc/dotenc/releases/tags/${tag}`,
				headers,
			),
		async (version) => {
			const pkg = await json(`${registry}/${version}`)
			if (pkg === undefined) return undefined
			if (pkg.version !== version || !pkg.gitHead)
				throw new Error(`Missing npm provenance for ${version}`)
			return pkg.gitHead
		},
		(tag) => git("rev-parse", `refs/tags/${tag}^{commit}`),
		overrides,
	)
	console.log(selected)
	if (process.env.GITHUB_OUTPUT) {
		for (const [key, value] of Object.entries(selected))
			appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`)
	}
}
