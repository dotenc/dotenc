import { expect, test } from "bun:test"
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { prepareDocsAssets } from "../scripts/docs-assets"

test("preserves both syntax palettes in the shared stylesheet", () => {
	const dir = mkdtempSync(join(tmpdir(), "dotenc-docs-assets-"))
	try {
		mkdirSync(join(dir, "_astro"))
		writeFileSync(
			join(dir, "_astro/ec.test.css"),
			"span[style^='--']:not([class]){color:var(--0)}",
		)
		writeFileSync(
			join(dir, "index.html"),
			'<link rel="stylesheet" href="/docs/_astro/ec.test.css"><link rel="preload" as="style" href="/docs/_astro/ec.test.css"><script>\n\tStarlightThemeProvider.updatePickers();\n</script><span style=" --0bg:#ffffff; --0:#ffee00;--1:#2244ff;">curl</span>',
		)
		prepareDocsAssets(dir)
		const html = readFileSync(join(dir, "index.html"), "utf8")
		const token = /data-ec-token="([a-f0-9]+)"/.exec(html)?.[1]
		const sheet = /href="\/docs\/_astro\/(code\.[a-f0-9]+\.css)"/.exec(
			html,
		)?.[1]
		expect(html).toContain(
			'src="/docs/_astro/theme-pickers.1a4641467bd2ba1b.js"',
		)
		expect(
			readFileSync(
				join(dir, "_astro/theme-pickers.1a4641467bd2ba1b.js"),
				"utf8",
			),
		).toBe("\n\tStarlightThemeProvider.updatePickers();\n")
		expect(token).toBeDefined()
		if (!sheet) throw new Error("Missing generated stylesheet")
		expect(html).not.toContain("ec.test.css")
		expect(html).not.toContain("style=")
		const css = readFileSync(join(dir, "_astro", sheet), "utf8")
		expect(css).toContain("span[data-ec-token]:not([class]){color:var(--0)}")
		expect(css).toContain(
			`[data-ec-token="${token}"]{--0bg:#ffffff;--0:#ffee00;--1:#2244ff}`,
		)
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test("only known framework scripts become same-origin executable assets", () => {
	const dir = mkdtempSync(join(tmpdir(), "dotenc-docs-assets-"))
	try {
		mkdirSync(join(dir, "_astro"))
		writeFileSync(
			join(dir, "index.html"),
			"<script>console.log('example')</script>",
		)
		expect(() => prepareDocsAssets(dir)).toThrow("Unrecognized inline script")
		expect([
			...new Bun.Glob("*.js").scanSync({ cwd: join(dir, "_astro") }),
		]).toEqual([])
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})
