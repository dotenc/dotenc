# Documentation guidance

Use Bun from the repository root. This workspace builds static Starlight pages
mounted at `/docs/` inside the existing GitHub Pages artifact.

- Author public guides in `src/content/docs/` at the path of their published route.
  The former guide paths in `docs/` are short pointers for existing links.
  The site imports the root security policy and the VS Code guide from
  `SECURITY.md` and `docs/VSCODE.md`.
  Use standard Markdown headings for important notes in shared guides. GitHub
  alert markers such as `[!IMPORTANT]` render as literal text on the site.
- Never edit or commit `src/content/docs/imported/`, `public/`, `.astro/`, or
  `dist/`. `bun run --cwd docs-site content:prepare` generates imported pages, CLI help, Markdown
  exports, and `llms.txt`. New generated routes need explicit sidebar entries.
- Keep complete provider examples in their canonical runbook or workflow template.
  Link to the relevant section from overviews and package READMEs.
- Keep source links, README compatibility anchors, and skill/provider URLs working.
  Update `legacy-anchors.json` if a migrated page moves. Do not publish internal
  plans or audit evidence through broad content globs.
- Check examples against the CLI, using disposable identities and an isolated
  home. Capture subprocess output; never expose private keys or decrypted data.
  Check release claims against the npm gitHead and GitHub tag. Run the same
  workflow checks against the published CLI and the source revision.
- Use a neutral docs wordmark and blue accents for links, focus, and the current
  page marker. Keep the original brand symbol. Test local search
  on the built preview: Starlight does not run Pagefind search in development.
  Configure code-block corners through Expressive Code `styleOverrides` so the
  title bar and code area share one frame; avoid overriding `pre` radii in CSS.
  Keep `astro build --force` in the production build to refresh cached Markdown
  when Expressive Code configuration changes its generated stylesheet hashes.
- Check theme switching, syntax colors, and a search result on the assembled
  stable snapshot with the deployed Content-Security-Policy. When Starlight
  changes an inline script, inspect its source before updating the digest in
  `scripts/docs-assets.ts`.
- Validation: root `bun run docs:check`, `bun run docs:test`,
  `bun run --cwd docs-site validate:cli`, `bun run site:build`,
  `bun run --cwd docs-site validate:links`, and `bun run lint`.
- `bun run docs:dev` starts the editing server on 127.0.0.1:4321.
  `bun run site:preview` serves the complete built site on 127.0.0.1:4322.
  Re-run content preparation after changing imported canonical files or CLI help,
  and rebuild the combined site before checking its preview.

## Publishing

PR builds preview the proposed docs. Production builds the homepage from main
and the docs from the newest stable CLI available on both npm and GitHub. Pages
checks npm's gitHead against the release tag and requires the binary archives
and checksums. Both publishers trigger this check. A docs-only merge stays in
preview until release.

For a correction to an installed version, branch from its current docs commit
(the release commit by default), apply the correction, and have it reviewed.
Keep the commit available on GitHub. In a PR to main, pin its full SHA for that
version in `release-overrides.json` and carry the correction into the current
guides. That pin change rebuilds Pages. The 0.15.8 entry supplies the initial
guides because the release predates the docs site. Build and smoke-test each
snapshot with the CLI for the selected release.
