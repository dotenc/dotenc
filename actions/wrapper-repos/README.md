# dotenc action wrapper repos

These directories are templates for four public GitHub Action repositories:

- `dotenc/setup-action`
- `dotenc/run-action`
- `dotenc/export-action`
- `dotenc/write-file-action`

Each wrapper provides a public action name such as `dotenc/export-action@v1`
and delegates to an implementation in this monorepo.

Publish flow:

1. Create the corresponding repository in the `dotenc` org.
2. Check out the wrapper repos locally under one parent directory.
3. Run:

   ```bash
   bun run actions:sync-wrappers -- --target-dir ../dotenc-action-wrappers
   ```

4. Review, commit, and push each wrapper repo.
5. Create or move the `v1` tag intentionally in each wrapper repo.

The setup, run, export, and write-file wrappers use the monorepo's shared
`v1` tag. Confirm that ref contains the intended implementation for those
wrappers before publishing them.

Maintain the diff wrapper directly in [`dotenc/diff-action`](https://github.com/dotenc/diff-action).
Verify the implementation commit with the diff action tests, typecheck, and
bundle check. Pin the wrapper's `uses` to that full commit SHA before publishing
the wrapper's `v1` tag.

Keep the wrapper repos intentionally small. The implementation, tests, and
security documentation live here.
