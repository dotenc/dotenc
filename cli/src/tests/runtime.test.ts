import { describe, expect, test } from "bun:test"
import { isSupportedCliRuntime } from "../runtime"

describe("CLI runtime support", () => {
	test.each([
		"20.19.5",
		"21.7.3",
		"invalid",
	])("rejects unsupported Node %s before loading commands", (version) => {
		expect(isSupportedCliRuntime({ node: version })).toBe(false)
	})

	test.each([
		"22.0.0",
		"22.24.0",
		"24.24.0",
		"26.15.0",
	])("accepts Node %s", (version) => {
		expect(isSupportedCliRuntime({ node: version })).toBe(true)
	})

	test("preserves standalone Bun binary behavior", () => {
		expect(isSupportedCliRuntime({ node: "20.0.0", bun: "1.4.5" })).toBe(true)
	})
})
