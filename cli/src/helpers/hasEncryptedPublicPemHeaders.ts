// CVE-2026-143948: older Node runtimes may prompt and block while parsing
// an encrypted-looking public PEM with OpenSSL's default password callback.
export function hasEncryptedPublicPemHeaders(content: string): boolean {
	if (!/(?:^|\r?\n)[ \t]*(?:Proc-Type|DEK-Info)[ \t]*:/i.test(content)) {
		return false
	}
	for (const [, label] of content.matchAll(/-----BEGIN ([A-Z0-9 ]+)-----/g)) {
		if (!label.includes("PRIVATE KEY")) return true
	}
	return false
}
