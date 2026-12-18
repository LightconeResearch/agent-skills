# Contributing

This repo turns one canonical set of skills into three install targets. The golden
rule: **edit the source, then regenerate.** Never hand-edit a generated file.

## Layout

| Path | Role | Edit? |
|---|---|---|
| `src/skills/<name>/SKILL.md` (+ `references/`, `scripts/`, `assets/`, `templates/`) | Canonical skills | ✅ |
| `src/agents/*.md` | Claude subagents | ✅ |
| `src/hooks/<plugin>/hooks.json`, `src/hooks/<plugin>/scripts/*.sh` | Per-plugin hooks | ✅ |
| `skills.config.json` | How skills compose into plugins | ✅ |
| `scripts/*.mjs` | Generator + validator | ✅ |
| `.claude-plugin/marketplace.json` | Claude marketplace manifest | ⚙️ generated |
| `.agents/plugins/marketplace.json` | Codex marketplace manifest | ⚙️ generated |
| `skills/**` | Flat skill copies for `npx skills` — owning plugin's tool pins substituted | ⚙️ generated |
| `plugins/**` | Per-plugin dirs — self-contained copies, tool pins substituted | ⚙️ generated |
| `manifest.json` | Skill/plugin registry | ⚙️ generated |

## Branches and releases

Two long-lived branches, each an install channel:

- **`main`**: the stable release. It's the default branch, so it's what
  `marketplace add LightconeResearch/agent-skills` installs.
- **`preview`**: the next release. Users who opt in follow it with
  `#preview` (Claude Code) or `--ref preview` (Codex); see the README.

Work on a feature branch and open the PR **against `preview`, not `main`**.
GitHub proposes `main` because it's the default branch, so pass
`gh pr create --base preview`. Do not bump plugin versions in that PR (see
[Versions](#versions)): after the merge, a workflow bumps them on `preview`,
and that is what ships the change to preview users.

To release, open a PR from `preview` into `main` and merge it unchanged. Stable
users then receive the version numbers `preview` already carries, even when
that skips numbers they never saw. Tag the merge if you want a named release.

Never commit directly to `main`. A fix for stable goes through `preview` and is
released like anything else. This keeps `main` an ancestor of `preview`, and
keeps every version number tied to one content.

Both branches keep the marketplace name `lightcone-research` and plain
`x.y.z` plugin versions, with no `-beta` suffixes. Neither harness reads
ordering or pre-release meaning into a version. Claude Code updates when the
version string differs from the installed one, even if it's "lower", and
Codex re-copies the plugin on `marketplace upgrade` either way. A second
marketplace name would only be a difference that every release PR has to
undo.

## Add a skill

1. Create `src/skills/<name>/SKILL.md` with frontmatter:
   ```yaml
   ---
   name: <name>            # lowercase-hyphen, must equal the directory name
   description: >          # ≤1024 chars: what it does + when to use it (trigger words)
     ...
   ---
   ```
   Keep the body under ~500 lines; offload detail to `src/skills/<name>/references/`.
2. If it shells out to a CLI tool (e.g. `astra`), invoke it through the pinned
   `uvx` form with the **literal version placeholder** — `uvx astra-tools@x.y.z
   <command>` — and add the **Prerequisites** preflight block (copy the pattern
   from `src/skills/astra/SKILL.md`): check the pinned CLI resolves, point to
   the uv install docs if `uvx` is missing, and use `--help` to discover
   syntax. See [Tool pins](#tool-pins) for how `x.y.z` becomes a real version.
3. Add the skill to the relevant plugin(s) in `skills.config.json` (`plugins[].skills`).
4. `npm run build && npm test`, then commit source **and** regenerated files together.

## Add or change a plugin

Edit `skills.config.json`:

- `version` — this plugin's own semver, independent of every other plugin.
  **Do not bump it in a PR**: a workflow does it after the merge (see
  [Versions](#versions)). Set it by hand only for a new plugin or for a
  deliberate minor or major version.
- `skills` — directly-owned skills (Claude exposes exactly these).
- `dependencies` — other plugins this one **bundles**. The generator inlines the full
  transitive closure (own + dependency skills, hooks, agents) as byte-copies (installers
  archive the dir and don't follow outward symlinks, so copies are required) under `plugins/<name>/`, so the plugin
  is self-contained and installs identically on both harnesses.
- `requires` — other plugins this one **depends on but does not bundle**. Documented
  only: the user installs the required plugin separately (surfaced in the README and the
  plugin description). Nothing is added to the closure.
- `hooks` — path to this plugin's own `src/hooks/<plugin>/hooks.json` (a plugin owns at
  most one). Hook commands reference the plugin root as `${CLAUDE_PLUGIN_ROOT:-$PLUGIN_ROOT}` —
  `CLAUDE_PLUGIN_ROOT` is the one root variable every harness defines (the `$PLUGIN_ROOT`
  fallback covers older harness versions) — and always spell script paths `hooks/scripts/<name>.sh`
  — the build flattens every closure hook tree under one `hooks/scripts/` dir. When a
  plugin bundles a dependency that also ships hooks (e.g. a plugin bundling `astra`), the
  generator **merges** the manifests: hook groups concatenate per event, scripts copy
  side by side (canonical script basenames must stay unique across plugins). `agents` —
  Claude subagent file paths.

Then `npm run build && npm test`.

## Versions

Both harnesses resolve updates per plugin from its `version`: Claude Code
skips `claude plugin update` when the resolved version matches its cache, and
Codex uses it as the install cache key. So a plugin must get a new version
each time its generated `plugins/<name>/` dir changes, including when it only
bundles a changed dependency (an `astra` change also changes every plugin
bundling it), and keep its version otherwise.

The `version-bump` workflow (`.github/workflows/version-bump.yml`) does this
after each push to `preview` that changes `plugins/`:

1. `scripts/bump-versions.mjs` finds, for each plugin, the commit on
   `preview`'s first-parent history where its current version was set, and
   bumps the patch version (`0.0.11` → `0.0.12`) if `plugins/<name>/` changed
   since then. It bumps each plugin once, however many merges came in.
2. `npm run build` carries the new versions into the generated manifests, and
   `npm run validate` checks them.
3. The job pushes one commit, `Bump plugin versions: …`, to `preview`.

So a routine PR does not touch a version, and two such PRs never conflict on
one. What this means for you:

- **Don't bump `version` in a PR.** Leave it as `preview` has it.
- **For a minor or major version** (say a release that should read `0.1.0`),
  set it in `skills.config.json` in the PR and run `npm run build`. The
  workflow keeps a version that changed in the merge, and bumps from it on the
  next change. Always set a number the plugin has never had: the workflow
  trusts a version you set, and a reused number would give old installs no
  update.
- **A new plugin** keeps the version it is added with.
- To bump by hand anyway (for example after the workflow failed): on an
  up-to-date `preview`, run `node scripts/bump-versions.mjs` (add `--dry-run`
  to only see what it would do), then `npm run build`, and commit and push
  the result to `preview`. Once this workflow is on `main` (after the next
  release), you can instead run it from the Actions tab with branch `preview`
  selected: GitHub offers a manual run only for workflows on the default
  branch, and the job skips any other branch.

The job stops without bumping if `preview`'s generated files differ from
`npm run build` (fix that drift in a PR first). `npm test` covers the bump
logic in `scripts/test-bump-versions.mjs`.

## Tool pins

Skills and hooks that invoke a CLI tool do it through a version-pinned `uvx`
run (or `npx` for an npm package, like `@lightcone-research/studio`), and
the version is **templated**, never written by hand:

- **Canonical sources use the literal placeholder** `x.y.z` — e.g.
  `uvx astra-tools@x.y.z validate astra.yaml`. A concrete version in
  `src/skills/` or `src/hooks/` fails `npm test`, so nothing in the sources ever looks
  like a number a contributor should wonder about updating.
- **Pins are declared per plugin** in `skills.config.json`, in each plugin's
  `tools` map (e.g. `"tools": { "astra-tools": "0.2.13" }`). A plugin's
  *effective* pins merge over its dependency closure — dependencies first, own
  entries win — so a plugin bundling `astra` inherits its pin unless it
  declares its own, and two plugins can ship the same skill pinned to
  different versions.
- **`npm run build` substitutes the pins** into the generated `plugins/<name>/`
  copies, and the owning plugin's pins (the first plugin listing the skill in
  its own `skills`) into the flat `skills/` copies (canonical files are never rewritten). The drift check compares each
  packaged file against the pin-substituted source, so generator and checker
  agree by construction.
- **Unpinned placeholders fail the build.** If a skill invokes
  `sometool@x.y.z` and no plugin bundling it declares a `sometool` pin, both
  `npm run build` and `npm test` fail naming the invocation — that's the
  reminder to add the pin.
- **To bump a version**: edit the one number in `skills.config.json`, run
  `npm run build`, commit. No other file changes.

Pin only the tool itself — never its transitive schema/data packages (e.g.
astra-spec is deliberately unpinned; the astra-tools release resolves it).

## Validation

`npm test` (alias `node scripts/validate.mjs`) checks:

- every skill's `name` is lowercase-hyphen and matches its directory;
- `description` is present and ≤ 1024 chars;
- plugins reference only skills/agents/hooks/deps that exist;
- canonical `src/skills/` and `src/hooks/` use the `@x.y.z` tool-pin placeholder (no
  concrete versions, no astra-spec pin), and no placeholder is left unpinned
  by the plugins that bundle it;
- the generated manifests and `skills/` + `plugins/` copies match what the current source
  would produce — packaged copies compared with the bundling plugin's tool
  pins applied (drift check);
- `skills/` and `plugins/` hold nothing the build didn't produce, and no
  `SKILL.md` exists outside `src/skills/` and those trees — `npx skills`
  installs the first copy of each skill name it finds, so a stray one (say, an
  `.agents/skills/` left by running the CLI inside this repo) would shadow the
  pinned copy.

For the real thing — installing each plugin into a throwaway environment and
confirming it loads — run the smoke suite (needs `claude`, `codex`, and `tmux`
on PATH; no LLM/API calls):

```bash
npm run smoke            # CLI install (both harnesses) + interactive tmux install (Claude)
npm run smoke -- --cli   # CLI only (hermetic; isolated config dirs)
```

## Local testing of the install paths

```bash
# Claude Code, against your local checkout:
claude plugin marketplace add ./           # or: /plugin marketplace add ./ in-session
claude plugin install astra@lightcone-research

# Validate the Claude plugin/marketplace manifests:
claude plugin validate .
claude plugin validate ./plugins/astra   # (Codex plugin.json layout)

# npx skills, from the repo (lists the generated skills/ copies — build first):
npx skills add ./ --list
```
