#!/usr/bin/env node

import { isSupportedCliRuntime } from "./runtime"

if (!isSupportedCliRuntime(process.versions)) {
	console.error(
		`dotenc requires Node.js 22 or newer for npm installations (found ${process.version}). Update Node.js or use a standalone dotenc binary.`,
	)
	process.exit(1)
} else {
	void import("./program")
}
