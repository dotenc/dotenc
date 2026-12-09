import { describe, expect, test } from "bun:test"
import { hasEncryptedPublicPemHeaders } from "../helpers/hasEncryptedPublicPemHeaders"

describe("encrypted public PEM rejection", () => {
	test.each([
		"Proc-Type: 4,ENCRYPTED",
		"DEK-Info: AES-128-CBC,00000000000000000000000000000000",
		" proc-type : 4,ENCRYPTED",
	])("rejects %s before native parsing", (header) => {
		const input = `-----BEGIN PUBLIC KEY-----\n${header}\n\nAQ==\n-----END PUBLIC KEY-----`
		expect(hasEncryptedPublicPemHeaders(input)).toBe(true)
	})

	test.each([
		"CERTIFICATE",
		"X509 CERTIFICATE",
		"TRUSTED CERTIFICATE",
	])("rejects encrypted %s aliases", (label) => {
		const input = `-----BEGIN ${label}-----\nProc-Type:4,ENCRYPTED\nDEK-Info: AES-128-CBC,00000000000000000000000000000000\n\nAQ==\n-----END ${label}-----`
		expect(hasEncryptedPublicPemHeaders(input)).toBe(true)
	})

	test("permits ordinary public PEM and encrypted private PEM", () => {
		expect(
			hasEncryptedPublicPemHeaders(
				"-----BEGIN PUBLIC KEY-----\nAQ==\n-----END PUBLIC KEY-----",
			),
		).toBe(false)
		expect(
			hasEncryptedPublicPemHeaders(
				"-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED",
			),
		).toBe(false)
	})
})
