#!/bin/sh
# Reviewed vendor package floors; sources and remaining exposure: docs-site/src/content/docs/ci/containers.md.
# Read-only, also run in each runtime image build before publication.
set -eu

# shellcheck source=/dev/null
. /etc/os-release

require_debian_version() {
	installed=$(dpkg-query -W -f='${Version}' "$1")
	if ! dpkg --compare-versions "$installed" ge "$2"; then
		printf '%s %s is below security minimum %s\n' "$1" "$installed" "$2" >&2
		exit 1
	fi
	printf '%s %s meets security minimum %s\n' "$1" "$installed" "$2"
}

require_alpine_version() {
	# apk evaluates revisions/backports using the distribution's version rules.
	if ! apk info --installed "$1>=$2" >/dev/null 2>&1; then
		printf '%s is missing or below security minimum %s\n' "$1" "$2" >&2
		exit 1
	fi
	apk list --installed "$1"
}

case "$ID:$VERSION_ID" in
	debian:13)
		require_debian_version apt '3.0.4'
		require_debian_version libapt-pkg7.0 '3.0.4'
		require_debian_version libc6 '2.41-12+deb13u5'
		require_debian_version libc-bin '2.41-12+deb13u5'
		require_debian_version libzstd1 '1.5.7+dfsg-1+deb13u1'
		require_debian_version passwd '1:4.17.4-2+deb13u1'
		require_debian_version login.defs '1:4.17.4-2+deb13u1'
		for package in libgssapi-krb5-2 libk5crypto3 libkrb5-3 libkrb5support0; do
			require_debian_version "$package" '1.21.3-5+deb13u2'
		done
		require_debian_version ca-certificates '20250419+deb13u1'
		require_debian_version zlib1g '1:1.3.dfsg+really1.3.1-1+deb13u1'
		require_debian_version openssl '3.5.7-1~deb13u3'
		require_debian_version libssl3t64 '3.5.7-1~deb13u3'
		require_debian_version openssl-provider-legacy '3.5.7-1~deb13u3'
		require_debian_version libpcre2-8-0 '10.46-1~deb13u3'
		require_debian_version perl-base '5.40.1-6+deb13u1'
		require_debian_version liblzma5 '5.8.1-1+deb13u2'
		;;
	alpine:3.24.*)
		require_alpine_version musl '1.2.6-r3'
		require_alpine_version musl-utils '1.2.6-r3'
		require_alpine_version ca-certificates '20261020-r0'
		require_alpine_version ca-certificates-bundle '20261020-r0'
		require_alpine_version zlib '1.4-r0'
		require_alpine_version libssl3 '3.5.9-r1'
		require_alpine_version libcrypto3 '3.5.9-r1'
		for package in openssh-client-common openssh-client-default openssh-keygen; do
			require_alpine_version "$package" '10.3_p1-r2'
		done
		;;
	*)
		printf 'No reviewed package floors for %s %s\n' "$ID" "$VERSION_ID" >&2
		exit 1
		;;
esac
