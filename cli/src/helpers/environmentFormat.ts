import { randomUUID } from "node:crypto"

type EnvironmentFormat = { version?: 1 | 2 } | { version: 3; id: string }

export const newEnvironmentIdentity = () => ({
	version: 3 as const,
	id: randomUUID(),
})

export const writableEnvironmentFormat = (
	source: EnvironmentFormat,
	upgrade = false,
) => {
	if (source.version === 3) return { version: 3 as const, id: source.id }
	return upgrade ? newEnvironmentIdentity() : { version: 2 as const }
}

export const environmentAad = (format: EnvironmentFormat, name: string) => {
	switch (format.version) {
		case 3:
			return Buffer.from(`dotenc:env:v3\0${format.id}`, "ascii")
		case 2:
			return Buffer.from(name, "utf-8")
		case 1:
		case undefined:
			return undefined
	}
}
