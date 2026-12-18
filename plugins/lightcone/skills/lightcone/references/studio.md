# The Lightcone studio

The studio is a read-only view of the analysis in the browser. Its Overview
puts the decisions on one side, each with its rationale, its options and
the insights behind them, and on the other the results those decisions
shape. You read the analysis through `astra.yaml`, `lc status --json` and the
astra CLI; the studio is for the user. Open it so they can see what you are
discussing instead of reading a paste of it.

## When to open it

- **Scoping**: once phase 2 has written inputs and outputs, so the user
  sees the analysis they described take shape, and keep it open from then
  on. Point to each decision as it is reviewed, and to the baseline when
  you finalize.
- **To show one thing**: a decision you propose to change, a result you
  just made or are interpreting, or two universes whose results disagree.
- **Not without a person**: in a headless run or CI there is no one to
  look at it.

## Launch it

It needs Node.js 20.19 or newer (`node --version`). If Node is missing,
tell the user what the studio needs; don't install it yourself. The first
launch on a machine downloads about 250 MB, so say so and wait for a yes
before that first one.

Start it from the project root, where `astra.yaml` sits:

```bash
npx -y @lightcone-research/studio@0.1.0 --no-open
```

- It serves until stopped, so start it in the background: your harness's
  background mode, or `nohup … > /tmp/lightcone-studio.log 2>&1 &`.
- When ready, it prints `http://localhost:<port>/`. The port is 5317 unless
  that one is taken, so read it from that line; never assume it.
- Start one per session and reuse its URL.
- `--no-open` keeps it from opening a page of its own, because you open the
  one you mean to show.
- If your sandbox blocks the download or a background server, give the user
  the command to run in their own terminal instead, from the project
  folder and without `--no-open`.

A project with no commits yet opens fine, so `lc init` is enough.

## Show something

Open the link in the user's browser with `open <url>` on macOS or
`xdg-open <url>` on Linux. Also put the link in your message, since that
is all the user has if they work on another machine: it then needs
`ssh -L <port>:localhost:<port> <host>` to reach.

| To show | Append to `http://localhost:<port>/` |
|---|---|
| The whole analysis | `#/overview` |
| One decision: its rationale, options and insights | `#/overview?decision=<ref>` |
| One result, with the decisions that shaped it | `#/overview?result=<ref>` |
| Universes side by side | `#/overview?u=<ref>&u=<ref>` |
| Only the decisions where those universes differ | add `&divergent=1` |

A `<ref>` is the element's address in the spec: `decisions.outliers`,
`outputs.fit_summary`, `universes.baseline`. Inside a sub-analysis, the
address starts with the sub-analysis' key: `clustering.decisions.weights`.

## Keep it in step with the spec

- **A page shows the spec as of its last load.** After you edit
  `astra.yaml`, a tab that is already open shows the old version. Open a
  fresh link, or ask the user to reload.
- **Validate before you point to it.** A spec that doesn't validate shows
  "The project did not resolve" and ASTRA's issues instead of the analysis.
- **Mid-scoping looks unfinished.** Until the baseline universe exists,
  every decision reads "No option selected", and results show as planned
  until `lc materialize` makes them.

## Stop it

The studio only reads, so leave it running while the user works with it.
When the work is done, stop the one you started by killing its `npx`
process, which takes the server down with it. Never stop a studio you didn't
start: the user may have their own open.
