---
name: migrate-project
description: >
  Upgrade a Lightcone project made before ASTRA 0.1 (with lc 0.5 or older)
  to ASTRA 0.1, keeping the results it can verify, with the script this
  skill ships. Use when a project's astra.yaml has `version:` instead of
  `spec_version:`, when it has a universes/ folder or
  results/<universe>/.<output>.manifest.json files, when
  .lightcone/upgrade.json exists (an upgrade in progress), when every `lc`
  verb refuses the spec as invalid ASTRA, or when the user asks to "upgrade
  the project", "migrate to ASTRA 0.1" or "convert the spec". Not for
  upgrading the lc CLI itself.
---

# Upgrading a project made before ASTRA 0.1

Read this when a project's `astra.yaml` has `version: "0.0.x"` where ASTRA
0.1 writes `spec_version:`, when a `universes/` folder or
`results/<universe>/.<output>.manifest.json` files sit in it, or when
`.lightcone/upgrade.json` exists: an upgrade is in progress, so pick it up
at [Resume](#resume-an-upgrade-in-progress). Such a project was made with
`lc` 0.5 or older. This `lc` reads only ASTRA 0.1, so every verb refuses
it until it is upgraded.

The upgrade is a script this skill ships: `scripts/upgrade.py`, in this
skill's folder (the lightcone plugin's session-start hook names its full
path). Run it with uv,
from the project's root:

```bash
uv run --script <this skill's folder>/scripts/upgrade.py begin
```

It converts what converts mechanically, lists what it could not, and then
**keeps the old results** where it can check that each is what its recipe
makes in the upgraded analysis. Your part is the list in between, and
keeping the user informed at every step. Below, `upgrade.py begin` stands
for that whole command.

**The point of an upgrade is to keep what was already made.** Every result
in `results/` cost the user compute, sometimes days of it, and may already
have been looked at, cited or shared. Treat each one as something to
preserve, and a rebuild as the last resort, taken only with the user's yes
after every way to keep the result has failed. Everything below serves that.

- [The rules](#the-rules)
- [0. Before you start](#0-before-you-start)
- [1. `upgrade.py begin`](#1-upgradepy-begin)
- [2. What `begin` left](#2-what-begin-left)
- [3. Validate, and commit](#3-validate-and-commit)
- [4. `upgrade.py finalize`](#4-upgradepy-finalize)
- [5. When `finalize` refuses](#5-when-finalize-refuses)
- [6. Check, and finish](#6-check-and-finish)
- [Resume an upgrade in progress](#resume-an-upgrade-in-progress)
- [Stop an upgrade](#stop-an-upgrade)

## The rules

- **Preserve every result you can.** `finalize` keeps a result only where
  nothing it was made from has changed, so during an upgrade change
  nothing a result is made from:
  - convert the spec **as written**: keep every command, option, input,
    input order and output id exactly as the old spec has them, even where
    you would write them differently. Tidy them after `finalize`, as an
    ordinary change, if the user wants;
  - edit no code, no data and no recipe, and run no `uv add`, until
    `finalize` has committed: a code change after a result was made is
    enough to refuse it. Changes the user wants go after the upgrade;
  - touch nothing in `results/` and no manifest: `finalize` reads them.
    Never delete, move or regenerate a result yourself;
  - after `finalize`, do not remake an adopted result: no `--refresh` on
    it, even when it is `behind`, unless the user asks.
- **Keep the user informed.** An upgrade rewrites their spec and decides the
  fate of every result they have, some of which took hours to make. Tell
  them before each step what it will do, and after it what it did, in a few
  lines: the checkpoints below say what to report. Nothing in an upgrade
  should come as a surprise when they next look at the repository.
- **Be conservative.** Do on your own only what is mechanical and certain:
  a field the table below maps one to one, an input already in the project,
  a quote's page. Stop and ask the user whenever an item needs a judgement
  (how to model a `when:`, whether to drop an output, where an outside input
  should come from), whenever `finalize` refuses a result that would take
  more than a few minutes to make again, and whenever you are unsure.
- **Say what each way costs.** Which results would be rebuilt, and roughly
  how long they took to make: each manifest gives `started_at` and
  `finished_at`.
- **Offer feedback.** The Lightcone team wants to hear about every upgrade
  that does not go through cleanly. Where one is blocked, or would cost a
  rebuild the user would rather avoid, offer to file it with the `feedback`
  skill, with their approval, so they can get support instead.
- **Never get past a refusal yourself.** No `--rebuild`, no deleted output,
  no reworded recipe, no edited result or manifest, without the user's yes.

## 0. Before you start

- `lc --version` must be the release the lightcone skill pins, or newer
  (the lightcone skill, *Before you drive `lc`*): the script runs `lc init`, and what it writes
  is for that `lc` to read. It also needs `uv`, which installed `lc`. Never
  convert the project by hand instead: run the script, then finish what it
  lists, sub-analyses included (step 2).
- In a sandbox, the script needs more than reading the project: network
  the first time (uv fetches the astra-tools it pins) and writes to uv's
  cache, and `finalize` commits, so it writes `.git`. Codex's default
  sandbox allows none of these. When a run is refused for that, ask the
  user to approve it outside the sandbox, saying why; never work around
  it.
- The tree must be clean: `git status`. Leave anything uncommitted to the
  user to commit or stash.
- Note what exists, so you can say afterwards what came back:
  `ls results/*/`, and the outputs and universes the old spec declares.
- **Sub-analyses.** Where the old spec declares `analyses:`, their results
  sit in folders of their own under `results/<universe>/`. The script
  converts only the top `astra.yaml`, and `finalize` keeps only the top
  analysis's results: a sub-analysis's spec is converted by hand, and its
  results are made again.
- Clusters launched by an older `lc` are not reused: `lc compute status`,
  `down` the ones you launched, and ask about the rest.

**Tell the user**, and wait for a yes: that the project predates ASTRA 0.1
and no verb works on it until it is upgraded; that the upgrade script will
rewrite the top `astra.yaml` and the project files, move `universes/` into
the spec, and keep each result it can verify, so nothing is computed again
for those; where there are sub-analyses, that each one's spec is converted
by hand and that none of their results can be kept, with what remaking them
would cost; that it commits twice, your commit of the converted analysis and its
own of the records; and that the old state stays in git history. Offer to
work on a branch (`git switch -c astra-0.1`).

## 1. `upgrade.py begin`

```bash
uv run --script <this skill's folder>/scripts/upgrade.py begin    # --json for one object
```

It marks the upgrade in `.lightcone/upgrade.json` (with the commit it began
from) before changing anything, then:

- converts the spec: lists become maps keyed by id, `version` becomes
  `spec_version`, `name` becomes `label`, decision `default`s and evidence
  `id`s go, `excluded: true` takes its reason, `notes` becomes
  `description`, `location: {page: N}` becomes `{value: page=N}`, an input's
  `source:` inside the project becomes `path:`, and `universes/*.yaml` move
  under `universes:` (a `baseline` is written from the defaults where there
  was no folder). Every id is kept, and the comments opening the file;
- drops the manifest line from `.gitattributes`, pins MySTRA and the ASTRA
  theme in `myst.yml`, and rewrites the report's `pm=true` and evidence ids;
- runs `lc init`, then ASTRA's validator.

It commits nothing and leaves `results/` alone. On a project that is
already ASTRA 0.1 it says so and changes nothing. It converts only the top
`astra.yaml`: it lists each sub-analysis's spec still to convert, and, first
of all, how many results belong to sub-analyses, which `finalize` cannot
keep.

**Tell the user** what it did (its *Done* list, in a sentence or two) and
what it left (its *Left for you* list, each item with where it is), and
which of those you will do yourself and which need them. When the list opens
with `results`, start there: whether to go on, with those results made
again, is the user's call, before any work on the rest.

## 2. What `begin` left

`begin` leaves everything it cannot convert with certainty exactly as
written, so the validator points at it too. Each item, and what it takes:

| Left as written | What 0.1 wants | Yours, or the user's? |
|---|---|---|
| an input `source:` that is a URL, an absolute path, or outside the project | a file in the project: `lc register <url-or-path> data/<name>` (the lightcone skill, on data) and `path: data/<name>`, under the same id; or an output built once whose recipe gets it | The user's: where the bytes live, and whether a download may change, are their choice |
| `type: analysis`, `from:`, `ref:`, `use_outputs:` on an input | a declaration under `analyses:`, its outputs read by address | The user's |
| an output with no `type`, `format` or `recipe.command` | all three. An output nothing makes is not an output | The user's: write the recipe, or drop the output |
| `when:` on an output or a decision | an entry of `switches:` with the gating decision and the cases (`uvx astra-tools@x.y.z spec switch`) | The user's: it is a modelling choice |
| `from:` on an output or a decision | read the other analysis's output, or name its decision, by address | Yours where the target is plain, else the user's |
| inline `analyses:`, or one declared outside the project | each a folder with its own `astra.yaml`, declared as `analyses: {<id>: {path: <folder>}}`, or another repository's by `url` and `commit`; a part with no decisions of its own folds into the parent instead | The user's |
| a sub-analysis's own `astra.yaml`, written before ASTRA 0.1 (one item each, nested ones included) | converted as `begin` converted the top (step 1), then the rows here for what is left in it; no universes of its own: the top's set its decisions by address (`stage.method: x`) | Yours where it maps as the top's did, once the user has agreed to go on; the rest as the rows here say |
| `narrative:` | prose in the report (`index.md`), the field removed | Yours: move it as written |
| `excluded: true` with no reason | `excluded: <the reason>` | The user's: only they know why |
| `notes:` beside a `description:` | one `description` | Yours: join them, changing no words |
| dropped `requires:` / `incompatible_with:` | only the universes that make sense are written | Yours: check that no universe combines what they ruled out; ask if one does |
| no universes, and a decision with no default | every universe written, each setting every decision | The user's |
| authors | `project.authors` in `myst.yml` | Yours: copy them as listed |
| `{astra:ref}` in the report | a block's `:label:` and MyST's `{ref}` | Yours |
| `pm=true` on a table's value | `err=<column>` naming the uncertainty | Yours, where the column is plain |

Two things `begin` does not decide either way:

- **Evidence that cites a result** (`artifact: fit`) is left unpinned,
  citing every universe's. Ask the user whether the claim rests on one
  universe's result (`fit#baseline`) before pinning it.
- **Quotes.** ASTRA 0.1 checks each quote on the page its location gives.
  Run `uvx astra-tools@x.y.z validate --verify-evidence`. Cache each paper
  in the edition its pages were taken from: an arXiv preprint and the
  journal version paginate differently. A journal DOI is added from its PDF,
  after checking that the PDF is the paper that DOI names (title, authors,
  journal reference): `uvx astra-tools@x.y.z paper add <doi> --pdf <file>`.
  A quote that is on another page than its location says needs the user's
  look before you change the location.

**Tell the user** each item you did, and ask about each that is theirs, one
at a time, with what each answer would mean for the analysis, and which
results it would put at risk. Where two answers are both sound, prefer the
one that leaves every command, option and input as it was.

## 3. Validate, and commit

```bash
uvx astra-tools@x.y.z validate --verify-evidence
uvx astra-tools@x.y.z info
git diff --stat
```

Validate until clean. Then check with `info` that each universe selects what
the old one did. **Show the user** the `git diff --stat` and the parts of
the spec that are not mechanical, and get their yes before committing.
Commit by path, never `git add -A`:

```bash
git add astra.yaml .gitattributes myst.yml index.md   # and whatever else you changed
git commit -m "Upgrade to ASTRA 0.1"
```

`git status` should come out clean but for files git does not track.

## 4. `upgrade.py finalize`

```bash
uv run --script <this skill's folder>/scripts/upgrade.py finalize    # --json for one object
```

It exits 0 when the upgrade is done, 1 when it refused (step 5), and 2 when
it could not run, with the reason on stderr.

It needs that commit and a clean tree, since each record it writes names
the commit. For every result the old engine made, it reads the run manifest
at the commit the upgrade began from, and adopts the result only where:

- the command the upgraded analysis gives is the one the manifest ran, and
  the options its universe selects are the manifest's;
- each input's bytes, and each adopted result it reads, are those the
  manifest read;
- the result's file holds the bytes the manifest made;
- no tracked file changed since the manifest's commit, apart from the spec
  (each sub-analysis's too, and its old `universes/`), prose, `myst.yml`,
  the environment files and this result's own verified inputs: anything
  else may be code its recipe runs.

A sub-analysis's result is never adopted: `finalize` refuses it for that
alone.

It runs no recipe. When every result is adopted (or named to rebuild, in
step 5), it moves an output now built once to its one place, writes each
record, removes the manifests and whatever was not adopted (a sub-analysis's
old files stay where they are, under `results/<universe>/<id>/`), and
commits that as one commit, with an `Adopted:` line naming each result's original commit.
A result whose environment has moved since comes out `behind`, as any
would. Results nothing made before the upgrade are listed as *unmade*.

**Tell the user** which results were adopted, and so kept without compute,
which will be rebuilt, which were never made, and the commit.

## 5. When `finalize` refuses

Nothing was written: it names each result and every reason. Sort them:

- **It belongs to a sub-analysis.** That is the only reason given, and the
  user heard at step 1 that these are made again. The list can be longer
  than `begin`'s count: it also names those never made. Remind them how many
  and what they cost, and with their yes name each with `--rebuild`, or,
  when these are the only refusals left, pass `--rebuild-unadopted`, which
  then names exactly them. Otherwise stop.
- **The conversion caused it.** A command you reworded, an input you
  reordered or renamed, a code file you touched. Put it back exactly as it
  was, commit, and run `finalize` again. Tell the user what you corrected.
  Exhaust this first: compare each refused result's reasons with what the
  upgrade changed (`git diff <base> HEAD`, the base being in
  `.lightcone/upgrade.json`) before concluding a result really differs.
- **The result really differs.** Code edited after it was made, an input
  changed, bytes not in this clone, a result that reads one that is refused.
  Do not choose. **Show the user** each refused result with its reasons, how
  long it took to make, and what follows each way:
  - rebuild it: `upgrade.py finalize --rebuild <result>` for each (or
    `--rebuild-unadopted` for all of them). Those are left `missing`, and
    `lc materialize` makes them, at that compute;
  - keep it: not possible through the script while a check fails. Offer to
    file the case with the `feedback` skill, so the Lightcone team can help;
  - wait: stop here; the upgrade stays in progress, and nothing is lost.

  Pass `--rebuild` only for the results the user named, never
  `--rebuild-unadopted` as a shortcut to finish while other refusals are
  left: each result it drops is compute the user paid for.

## 6. Check, and finish

```bash
lc status
lc materialize --check
```

Adopted results are `ok` or `behind`; rebuilt and unmade ones are `missing`.
If any are missing, confirm the compute with the user, get a cluster
(the lightcone skill, *Get a cluster*) and `lc materialize <cluster>`. Targets are
spelled `fit` and `fit#baseline` now.

Then, telling the user as you go:

- **The report** (the lightcone skill, on reporting): build it with `myst build`
  and read the diagnostics. The page's universe is the first one written in
  `astra.yaml`; evidence is addressed by index (`findings.sig.0`).
- **`AGENTS.md`**: update its commands and anything naming old states,
  targets, manifests or `universes/`, and add a Project Notes line saying
  when the project was upgraded, which results were adopted and which were
  rebuilt.
- **Sharing**: the RO-Crate view is gone; a project is shared with
  `lc publish` (the lightcone skill, on publishing), whose choices are the user's.
  It sends the files under `data/` that were added to git to the
  project's store with the results, for anyone who can read the project:
  say so before the user publishes. Where it warns that a registered input
  comes from a folder no SSH address reaches, offer to register it again
  with `--ssh` (the lightcone skill, on data).

**Tell the user** the outcome in a few lines: the two commits, what was
kept, what was rebuilt and what it cost, anything left for them.

## Resume an upgrade in progress

`.lightcone/upgrade.json` means `upgrade.py begin` ran and `finalize` has
not succeeded. Do not run `begin` again: it refuses. **Tell the user** that
an upgrade is in progress and where it stands, then:

- spec still `version:`, or uncommitted changes: `begin` converted the
  project, or failed part-way. Run `lc init` if `begin` failed in it, then
  carry on from [step 2](#2-what-begin-left);
- spec at 0.1 and committed: carry on from [step 4](#4-upgradepy-finalize).

## Stop an upgrade

`upgrade.py abort` only forgets the upgrade, by deleting the marker. What
`begin` changed stays in the working tree, and any commit stays. **Tell the
user** that, and ask before undoing anything: with nothing committed since
`begin`, `git restore --source=HEAD --staged --worktree -- .` puts every
tracked file back; a commit since needs a `git reset` of their choosing.
