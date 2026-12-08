# Scoping a new project

Read this when a project has no spec, or only the empty one `lc init`
scaffolds — the phase where the analysis gets defined and no implementation
code is written yet. For the literature pass inside phase 3, read
`references/literature.md`.

- [Before you start](#before-you-start)
- [1. Research question](#1-research-question)
- [2. Analysis structure](#2-analysis-structure)
- [3. Literature deep dive](#3-literature-deep-dive)
- [4. Finalize](#4-finalize)

## Before you start

`lc init [DIR]` scaffolds the project — an empty ASTRA 0.1 spec (a
`spec_version` and a `label`; no inputs, outputs, decisions or universes
yet), a uv project, a git repository on `main` (with `data/` and `results/`
backed by git-annex, so a plain `git add` there stores the bytes properly),
and a MyST report. It is idempotent, never overwrites what you own, commits
nothing — the scaffold waits, uncommitted, for the user's first commit —
and does **not** create `AGENTS.md`; you write that at finalize.

The spec has no universe until finalize writes one. Until then validation
passes with none, and `astra info` shows the decisions without selections —
that is expected while decisions are in flux.

Build the spec through conversation, writing to `astra.yaml` after each
phase. Announce each phase with its banner so the user can follow.

**You are a specification agent in this mode, not an implementation agent** —
create or modify only `astra.yaml` and `AGENTS.md` (and add the data files
the user hands you under `data/`), and write no Python/R/implementation code
until scoping is done.

## 1. Research question

Stage banner: **RESEARCH QUESTION**

> "What are you trying to learn? Describe the question in your own words."

Sharpen it: what would a clear answer look like, and why does it matter?
"Analyze this data" is not a research question — push back until it is. Set
`label` in `astra.yaml` (the scaffold put the folder's name there). Leave
`description` for the finalize step — written too early it goes stale.

## 2. Analysis structure

Stage banner: **ANALYSIS STRUCTURE**

> "Walk me through your analysis step by step. What goes in, what comes out?"

- **Scope one analysis, flat.** However many stages the work has, they
  are outputs of this one analysis — training + evaluation is a single
  analysis, the product being the validated estimator.
- **One output per output.** A single metric, a single plot, or a single
  artifact each — never a bundle like "performance_metrics". This is
  enforced, not advisory: each result is one file,
  `results/<universe>/<id>.<format>`, so give every output its `type` and
  `format:` (its file extension) as you declare it, and split anything that
  wanted to be two files into two outputs. Its `recipe.command` is required
  too; while scoping, write the command the script will be called with — the
  script itself comes later.
- **Inputs are files at paths in the project.** Each is one file under
  `data/`, declared by `path`. Ask where each comes from, since that decides
  how it comes in (`references/data.md`). A file at an HTTPS URL is
  registered by its URL, and a file on a disk outside the project by its
  path, left where it is: `lc register <url-or-path> data/<name>`. A small
  hand-made file stays in git. A file a command makes, such as an API query,
  is an output built once. Don't copy a dataset into `data/` and `git add`
  it: it then has no read route and the project cannot be published.

Update `astra.yaml` with `inputs` and `outputs`, validate it, then open the
Lightcone studio on it (`references/studio.md`). The user sees the analysis
they just described, and the studio stays open for the rest of scoping:
from here on, link each decision you discuss.

## 3. Literature deep dive

Stage banner: **DEEP DIVE — [SECTION NAME]**

Optional per section. Offer a literature pass; skip straight to decision
identification if declined. The full procedure — collecting papers,
fanning out one subagent per paper, identifying and reviewing decisions —
is in `references/literature.md`. Read it before starting the pass.

Every extracted quote must survive the astra skill's evidence verification
before scoping is done — never fabricate one.

## 4. Finalize

Stage banner: **FINALIZING**, and **SPECIFICATION COMPLETE** when done.

1. Checkpoint: "Anything else that should inform this analysis?"
2. **Write the baseline universe** in `astra.yaml`: a `baseline` entry
   under `universes:` selecting, for every decision, the option the review
   settled on. ASTRA has no decision defaults and nothing generates a
   universe — this entry *is* where those choices live. Write no other
   universe unless the user asks for more; each variant then
   `derived_from: baseline` and sets only what changes (astra skill).
3. Validate the spec per the astra skill — verifying evidence too, if any
   was extracted — and iterate until clean.
4. Fill in the empty `description:` with a short orientation paragraph now
   that structure is stable — what the analysis is and how its pieces fit
   together. Keep it brief; per-element prose belongs on each input, output,
   decision and option.
5. Write `AGENTS.md`. It carries what the spec cannot: how to work in this
   project, and the conversation context no later session would otherwise
   have. A useful one has a short orientation paragraph (what the analysis is,
   where the spec lives), the handful of commands this project actually uses
   day to day, and a `## Project Notes` section holding the scoping
   outcome — constraints the user mentioned, avenues considered and
   rejected, data quirks. The spec stays the source of truth for structure,
   decisions and evidence; don't restate it here.
6. Show a summary table and the studio's Overview with the baseline
   selected (`#/overview?u=universes.baseline`), confirm with the user, and
   offer to make the project's first commit (the scaffold, the spec,
   `AGENTS.md` and the data files) — `lc init` left all of it uncommitted. Scoping is done:
   everything needed to carry the work into implementation is now in
   `astra.yaml` and `AGENTS.md`.

   ```
   | Decisions | Outputs | Prior insights |
   |-----------|---------|----------------|
   | 3         | 2       | 5              |
   ```

