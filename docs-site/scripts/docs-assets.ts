import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parse, serialize, type DefaultTreeAdapterTypes as Tree } from "parse5"

const hash = (text: string) => createHash("sha256").update(text).digest("hex")

// Only promote reviewed Starlight UI scripts to executable assets. Markdown
// examples and future, unfamiliar inline scripts must never gain this privilege.
const shellScripts = new Map([
	[
		"556a395a9e1aa928fa9d280ca5e029f5c2a279aa087f015402e9c056e808e600",
		"theme-provider",
	],
	[
		"1a4641467bd2ba1b71fdcbf3bee915917d892595be0dd3e556bec15fc4de7eaa",
		"theme-pickers",
	],
	[
		"9d53bdf1619d240e72ba9d7f30076e906a94952e8fb2e7fb249145e62916a9b4",
		"theme-select",
	],
	[
		"7ffcc0504ef8b9c737258a78af8410be42687e841d90e2211d82be8de67a7a4a",
		"search-shortcut",
	],
	[
		"84fe3cb14cb04c05f2836daabe974e0bf718200f0c7cf74a11b3c2fe6bc69383",
		"language-select",
	],
	[
		"b9c3df75873d14f22f6e69e7f440afdde2ca60bb7cfe178c3c543e84d4e7ea36",
		"mobile-menu",
	],
	[
		"c17db23800de57e34c9e07e50f9b988b7be5e744870b8b1f335126ca5563957e",
		"sidebar-init",
	],
	[
		"ede095e23b6caf8b789276f773814244f7aeec619978e5061375ef5a2c745ce4",
		"sidebar-scroll",
	],
	[
		"560ae070a06f20cdd7a622c9e9f12fd55cba60707094a2e462d15d7c1328b93a",
		"sidebar-state",
	],
])

function* elements(parent: Tree.ParentNode): Generator<Tree.Element> {
	for (const child of parent.childNodes) {
		if (!("tagName" in child)) continue
		yield child
		yield* elements(child)
		if ("content" in child)
			yield* elements(child.content as Tree.DocumentFragment)
	}
}

// Each snapshot has its own Starlight palette. Keep the generated theme
// selectors, font styles, and fallbacks intact in the external stylesheet.
const tokenDeclaration =
	/^--\d+(?:bg|fs|fw|td)?:(?:#[\da-f]{3,8}|italic|bold|underline|line-through|[1-9]00)$/i

export function prepareDocsAssets(directory: string) {
	const assets = new Map<string, string>()
	const files = [...new Bun.Glob("**/*.html").scanSync({ cwd: directory })]
	const pages = []
	const palette = new Map<string, string>()
	const codeSheets = new Map<string, string>()
	for (const file of files) {
		const path = join(directory, file)
		const page = parse(readFileSync(path, "utf8"))
		let hasTokens = false
		const codeStyles: Tree.Element["attrs"] = []
		for (const el of elements(page)) {
			const attr = (name: string) => el.attrs.find((a) => a.name === name)
			if (el.tagName === "script" && !attr("src")) {
				const type = attr("type")?.value
				if (type && type !== "module" && type !== "text/javascript") continue
				const source = el.childNodes
					.map((n) => ("value" in n ? n.value : ""))
					.join("")
				const digest = hash(source)
				const name = shellScripts.get(digest)
				if (!name)
					throw new Error(`Unrecognized inline script in ${file}: ${digest}`)
				const asset = `${name}.${digest.slice(0, 16)}.js`
				assets.set(asset, source)
				el.attrs.push({ name: "src", value: `/docs/_astro/${asset}` })
				el.childNodes = []
			}
			const href = attr("href")
			if (
				el.tagName === "link" &&
				href &&
				/^\/docs\/_astro\/ec\.[\w-]+\.css$/.test(href.value)
			)
				codeStyles.push(href)
			const style = attr("style")
			if (el.tagName !== "span" || !style || !/^\s*--\d/.test(style.value))
				continue
			const declarations = style.value
				.split(";")
				.map((d) => d.trim())
				.filter(Boolean)
			if (!declarations.every((d) => tokenDeclaration.test(d)))
				throw new Error(`Unexpected syntax style in ${file}`)
			const value = declarations.join(";")
			const id = hash(value).slice(0, 16)
			hasTokens = true
			palette.set(id, value)
			style.name = "data-ec-token"
			style.value = id
		}
		if (hasTokens && !codeStyles.length)
			throw new Error(`Missing code stylesheet in ${file}`)
		pages.push({ path, page, codeStyles })
	}
	const rules = [...palette]
		.sort()
		.map(([id, declarations]) => `[data-ec-token="${id}"]{${declarations}}`)
		.join("\n")
	for (const { path, page, codeStyles } of pages) {
		for (const link of codeStyles) {
			const href = link.value
			let name = codeSheets.get(href)
			if (!name) {
				const original = readFileSync(
					join(directory, href.slice("/docs/".length)),
					"utf8",
				)
				const selector = "span[style^='--']:not([class])"
				if (!original.includes(selector))
					throw new Error("Unrecognized Expressive Code token selector")
				const css =
					original.replaceAll(selector, "span[data-ec-token]:not([class])") +
					"\n" +
					rules
				name = `code.${hash(css).slice(0, 16)}.css`
				assets.set(name, css)
				codeSheets.set(href, name)
			}
			link.value = `/docs/_astro/${name}`
		}
		writeFileSync(path, serialize(page))
	}
	for (const [name, content] of assets)
		writeFileSync(join(directory, "_astro", name), content)
}
