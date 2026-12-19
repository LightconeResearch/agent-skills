<div align="center">

# 🔭 Lightcone Research — Agent Skills

**Portable, open-standard skills that teach coding agents the [Lightcone Research](https://github.com/LightconeResearch) stack.**

[![Agent Skills standard](https://img.shields.io/badge/standard-Agent%20Skills-7c3aed?style=for-the-badge)](https://agentskills.io)
[![License](https://img.shields.io/badge/license-BSD--3--Clause-blue?style=for-the-badge)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.0.2-success?style=for-the-badge)](skills.config.json)

[![Claude Code](https://img.shields.io/badge/Claude%20Code-✓-d97757?style=flat-square&logo=anthropic&logoColor=white)](https://claude.com/claude-code)
[![Codex](https://img.shields.io/badge/Codex-✓-000000?style=flat-square&logo=openai&logoColor=white)](https://github.com/openai/codex)
[![Skills](https://img.shields.io/badge/skills-4-7c3aed?style=flat-square)](#-skills)
[![Plugins](https://img.shields.io/badge/plugins-2-7c3aed?style=flat-square)](#-plugins)

</div>

---

Agent skills for the [Lightcone Research](https://github.com/LightconeResearch)
stack, packaged as plugins to work across Claude Code, Codex,
and other compatible agents.

## 📦 Prerequisites

Some plugins have Python dependencies that install themselves on first use.
The only prerequisite is `uv`: [https://docs.astral.sh/uv/getting-started/installation/](https://docs.astral.sh/uv/getting-started/installation/).

The `lightcone` plugin can also open the Lightcone studio, a view of the
analysis in the browser. That needs [Node.js](https://nodejs.org/) 20.19 or
newer, and the first launch downloads about 250 MB.

## 🛒 Add the marketplace

One-time setup: register this repository as a plugin marketplace in your
harness. It registers under the name `lightcone-research`, which is the
`@lightcone-research` suffix in the install commands below.

<details>
<summary><b>Claude Code</b></summary>

```bash
claude plugin marketplace add LightconeResearch/agent-skills
```

</details>

<details>
<summary><b>Claude App</b></summary>

Open **Customize → Plugins → Add → Add marketplace → Add from repo** and paste
`https://github.com/LightconeResearch/agent-skills`.

</details>

<details>
<summary><b>Codex CLI</b></summary>

```bash
codex plugin marketplace add LightconeResearch/agent-skills
```

</details>

<details>
<summary><b>Codex App</b></summary>

Open **Plugins** from the arrow beside **Create** and add the
`LightconeResearch/agent-skills` marketplace.

</details>

## 🧩 Plugins

| Plugin | Skills | Adds |
|---|---|---|
| **`astra`** | `astra` | authoring guidance for [ASTRA](#-skills) analysis specs (`astra.yaml`); validate-on-save & session-start hooks |
| **`lightcone`** | `lightcone`, `feedback`, `migrate-project`, `astra` | end-to-end guidance for working on a Lightcone project with the `lc` CLI — scoping, implementation, materialization, publishing, showing decisions and results in the Lightcone studio, and reporting bugs or feedback on the stack as GitHub issues. Bundles the `astra` plugin (skill + hooks), so installing `lightcone` alone gets the full stack — don't install `astra` alongside it |

## 🚀 Install a plugin

Plugin skills are namespaced by plugin name: once a plugin is installed, invoke
its skills as `/<plugin>:<skill>` in Claude or `$<plugin>:<skill>` in Codex.
The examples below install `astra`; substitute any plugin from the table above.

<details>
<summary><b>Claude Code</b></summary>

```bash
claude plugin install astra@lightcone-research
```

Then invoke `/astra:astra` in a session.

</details>

<details>
<summary><b>Claude App</b></summary>

In **Customize → Plugins**, choose `astra` from the `lightcone-research`
marketplace, then invoke `/astra:astra`.

</details>

<details>
<summary><b>Codex CLI</b></summary>

```bash
codex plugin add astra@lightcone-research
```

Then invoke the skill in Codex, for example `$astra:astra`.

</details>

<details>
<summary><b>Codex App</b></summary>

Open **Plugins** from the arrow beside **Create**, then search for and install
`astra`. Invoke `/astra:astra`.

</details>

## 🧪 Preview channel

`main` is the stable release, and what the commands above install. The
`preview` branch carries the next release ahead of time: changes land there
first and reach `main` once they hold up. It may expect pre-release versions of
`astra-tools` and `lightcone-cli`.

To follow it, register the marketplace from the `preview` branch. Both
branches use the same marketplace name, `lightcone-research`, so remove the
stable one first; removing it also uninstalls its plugins.

<details>
<summary><b>Claude Code</b></summary>

```bash
claude plugin marketplace remove lightcone-research
claude plugin marketplace add 'LightconeResearch/agent-skills#preview'
claude plugin install lightcone@lightcone-research

# Later, pick up new preview changes (then restart the session)
claude plugin marketplace update lightcone-research
claude plugin update lightcone@lightcone-research
```

</details>

<details>
<summary><b>Codex CLI</b></summary>

```bash
codex plugin marketplace remove lightcone-research
codex plugin marketplace add LightconeResearch/agent-skills --ref preview
codex plugin add lightcone@lightcone-research

# Later, pick up new preview changes
codex plugin marketplace upgrade lightcone-research
```

</details>

To go back to stable, run the same three commands without `#preview` or
`--ref preview`. The `lc` CLI is installed separately and doesn't switch back
with the plugin, so also reinstall the `lightcone-cli` version the stable
plugin asks for.

## 🧰 Skills-only install (any agent)

The skills alone also install into [many more agents](https://github.com/vercel-labs/skills/blob/main/docs/agents.md)
— OpenCode, Cursor, Gemini CLI, GitHub Copilot and dozens more — with the
[`skills` CLI](https://github.com/vercel-labs/skills) (needs Node.js 22.20+).
You get the skills but **not the plugin hooks**: no automatic validation on save
and no session-start checks. The skills still work without them; the agent runs
those checks itself.

```bash
# Choose skills and agents interactively; installs into the current project
npx skills add LightconeResearch/agent-skills

# Or in one go: all four skills, for all your projects (-g), into chosen agents
npx skills add LightconeResearch/agent-skills --skill astra --skill lightcone --skill feedback --skill migrate-project -g -a opencode -a gemini-cli -y

# Later, pick up new versions
npx skills update
```

Install `astra` together with `lightcone`: the `lightcone` plugin bundles it,
but a skills-only install doesn't. Skills installed this way aren't namespaced
by plugin (for example `/astra` rather than `/astra:astra` in Claude Code).

## ✨ Skills

| Skill | What it does |
|---|---|
| [`astra`](skills/astra) | Teaches the agent to author and revise an `astra.yaml`: the judgment a schema can't carry — what deserves to be a decision, when to split a sub-analysis, how to back claims with verifiable evidence. |
| [`feedback`](skills/feedback) | Teaches the agent to turn a bug, feature request or docs problem with the Lightcone stack into a sanitized GitHub issue in [LightconeResearch/feedback](https://github.com/LightconeResearch/feedback): gather evidence from the session, check for duplicates, and file only the draft you approved. |
| [`lightcone`](skills/lightcone) | Teaches the agent to work on a Lightcone project at any phase: interview the user to scope a new analysis, orient and summarize when resuming one, and drive the `lc` workflow — integrate recipes, materialize outputs, interpret status, diagnose failures, publish. |
| [`migrate-project`](skills/migrate-project) | Teaches the agent to upgrade a Lightcone project made before ASTRA 0.1 (with lc 0.5 or older) to ASTRA 0.1 with the script the skill ships, keeping the results it can verify. Not for upgrading the `lc` CLI itself. |

## 📄 License

BSD 3-Clause — see [LICENSE](LICENSE). Copyright (c) 2026, Centre National de la Recherche Scientifique (CNRS) and The Regents of the University of California.

<div align="center">
<sub>Built with ❤️ by <a href="https://github.com/LightconeResearch">Lightcone Research</a> · Skills follow the open <a href="https://agentskills.io">Agent Skills standard</a></sub>
</div>
