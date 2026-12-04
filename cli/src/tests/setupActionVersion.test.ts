import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import pkg from "../../package.json"

const repositoryRoot = path.resolve(import.meta.dir, "../../..")

const getDefaultVersion = (contents: string) => {
	const match = contents.match(
		/^ {2}version:\n(?: {4}.*\n)*? {4}default: ([^\n]+)$/m,
	)
	if (!match) throw new Error("setup action has no version default")
	return match[1].trim()
}

describe("setup action version pin", () => {
	test("pins the setup action default to the tested CLI version", () => {
		const action = readFileSync(
			path.join(repositoryRoot, "actions/setup/action.yml"),
			"utf-8",
		)
		const defaultVersion = getDefaultVersion(action)

		expect(defaultVersion).toBe(pkg.version)
		expect(defaultVersion).not.toBe("latest")
	})
})
