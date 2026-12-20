export function isSupportedCliRuntime(versions: {
	node: string
	bun?: string
}): boolean {
	if (versions.bun) return true
	return Number(versions.node.split(".")[0]) >= 22
}
