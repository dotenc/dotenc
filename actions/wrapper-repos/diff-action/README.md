# diff-action

Report changes to encrypted environments on pull requests. Reviewers can see
variable names, recipient changes, and whether a value changed. This can expose
easily guessed values. Grant the dedicated diff identity access only to
environments suitable for disclosure to everyone who can read the pull request. In a public repository, anyone can read the report.

For a public repository, first [check the Actions event policy for the diff workflow](https://dotenc.org/docs/ci/github-actions/#actions-policy-for-public-repositories).

In an initialized dotenc repository with an authenticated GitHub CLI, run:

```bash
dotenc tools install-github-diffs --environment .env.production.enc
```

The installer pins the action to a reviewed commit. The privileged job must
run trusted code and must never check out or execute pull-request code.

See the [GitHub Actions runbook](https://dotenc.org/docs/ci/github-actions/#redacted-pull-request-diffs)
for the redacted report format, fork policy, and manual setup.
