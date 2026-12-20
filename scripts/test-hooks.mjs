#!/usr/bin/env node
// Hermetic tests for the astra hook shims (no jq/sed/awk contracts, no
// network, no real astra).
//
// The shims are deliberately thin: string-match the raw payload, then
// delegate to the pinned `uvx astra-tools@<pin>` invocation, whose plain-text
// report (always on stdout) the shim JSON-escapes in pure bash and splices
// into the response envelope. So the tests stub uvx (controllable exit code +
// invocation log) and assert the shim's halves: the prefilter (non-ASTRA
// events exit silently WITHOUT invoking uvx), the delegation (correct astra
// arguments), and the envelope (every emitted line must JSON.parse, with the
// spliced report intact — quotes, backslashes, tabs and box-drawing
// characters included, and control characters dropped).
//
// A fake `astra` that always SUCCEEDS also sits on PATH: if any script ever
// regresses to running a PATH astra instead of uvx, the expected FAILED
// message flips to passed and the assertions break.

import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const SCRIPTS = join(ROOT, "src/hooks/astra/scripts");
const scratch = mkdtempSync(join(tmpdir(), "astra-hook-"));
const project = join(scratch, "project");
const bin = join(scratch, "bin");
const uvxLog = join(scratch, "uvx-invocations.log");

const SPEC = 'spec_version: "0.1.0"\nlabel: test\n';
const LEGACY_SPEC = 'version: "0.0.13"\nname: test\n';
mkdirSync(project, { recursive: true });
mkdirSync(bin);
// Every hook run gets a scratch TMPDIR, so no test can write state into the
// real temp folder. The state folder's name carries the user id as bash sees
// it ($UID), which is also what the hooks use.
const defaultTmp = join(scratch, "tmp");
mkdirSync(defaultTmp);
const STATE = `astra-hooks-${spawnSync("bash", ["-c", "echo $UID"], { encoding: "utf8" }).stdout.trim()}`;
// Folder modes and symlinks are POSIX checks; NTFS under Git Bash has neither
// in a form these assertions can read.
const POSIX = process.platform !== "win32";
writeFileSync(join(project, "astra.yaml"), SPEC);
// The fake prints what astra prints: a plain-text report on stdout, here
// carrying every character the shim must escape (quotes, a backslash, a tab,
// box drawing, and an ESC it must drop). FAKE_UVX_GARBAGE simulates a
// toolchain that never got to astra (uvx resolution failure, crash): noise
// on stderr and nothing on stdout.
writeFileSync(
  join(bin, "uvx"),
  `#!/bin/sh
echo "$*" >> "${uvxLog}"
if [ -n "\${FAKE_UVX_GARBAGE}" ]; then
  echo "error: no interpreter found" >&2
  exit 2
fi
printf 'fake report: %s\\n  1:1 error X with "quotes" and a \\\\backslash\\tand a tab \\342\\224\\217\\033[1m\\n' "$*"
exit "\${FAKE_UVX_RC:-1}"
`,
  { mode: 0o755 },
);
writeFileSync(join(bin, "astra"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });

function run(script, input, env = {}, cwd = project) {
  const result = spawnSync("bash", [join(SCRIPTS, script)], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, TMPDIR: defaultTmp, PATH: `${bin}${delimiter}${process.env.PATH}`, ...env },
    input,
  });
  if (result.status !== 0) {
    throw new Error(`${script}: exited ${result.status}\n${result.stdout}${result.stderr}`);
  }
  return result.stdout;
}

function parsedContext(label, stdout, expectedEvent) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(`${label}: output is not valid JSON\n${stdout}`);
  }
  const out = parsed.hookSpecificOutput;
  if (out.hookEventName !== expectedEvent) {
    throw new Error(`${label}: expected ${expectedEvent}, got ${out.hookEventName}`);
  }
  return out.additionalContext;
}

function assertIncludes(label, haystack, needle) {
  if (!haystack.includes(needle)) {
    throw new Error(`${label}: missing ${JSON.stringify(needle)}\n${haystack}`);
  }
}

function assertExcludes(label, haystack, needle) {
  if (haystack.includes(needle)) {
    throw new Error(`${label}: unexpected ${JSON.stringify(needle)}\n${haystack}`);
  }
}

function assertSilent(label, stdout, before) {
  if (stdout !== "") throw new Error(`${label}: expected no output\n${stdout}`);
  if (uvxCalls().length !== before) throw new Error(`${label}: uvx was invoked`);
}

// The spliced report, character for character: what survives the escaping.
function assertReport(label, context) {
  assertIncludes(label, context, "fake report:");
  assertIncludes(label, context, 'with "quotes" and a \\backslash\tand a tab ┏[1m');
  assertExcludes(label, context, "\u001b");
}

const uvxCalls = () => (existsSync(uvxLog) ? readFileSync(uvxLog, "utf8").trim().split("\n") : []);

try {
  // --- validate-on-save ---------------------------------------------------
  const writePayload = JSON.stringify({
    cwd: project,
    tool_name: "Write",
    tool_input: { file_path: join(project, "astra.yaml") },
    tool_response: {},
  });

  // Failing validation → FAILED message with the spliced report.
  let context = parsedContext(
    "save/fail",
    run("validate-on-save.sh", writePayload),
    "PostToolUse",
  );
  assertIncludes("save/fail", context, "ASTRA validation FAILED");
  assertReport("save/fail", context);
  const [firstCall] = uvxCalls();
  assertIncludes("save/fail uvx args", firstCall, "astra-tools@");
  assertIncludes("save/fail uvx args", firstCall, " validate");

  // Passing validation → single-line passed message.
  context = parsedContext(
    "save/pass",
    run("validate-on-save.sh", writePayload, { FAKE_UVX_RC: "0" }),
    "PostToolUse",
  );
  assertIncludes("save/pass", context, "ASTRA validation passed");

  // Toolchain failure (nothing on stdout) → toolchain message, valid JSON.
  context = parsedContext(
    "save/toolchain",
    run("validate-on-save.sh", writePayload, { FAKE_UVX_GARBAGE: "1" }),
    "PostToolUse",
  );
  assertIncludes("save/toolchain", context, "toolchain problem");

  // Codex apply_patch payloads trigger through the same string prefilter.
  const patchPayload = JSON.stringify({
    cwd: project,
    tool_name: "apply_patch",
    tool_input: { command: "*** Begin Patch\n*** Update File: astra.yaml\n*** End Patch" },
    tool_response: {},
  });
  context = parsedContext("save/patch", run("validate-on-save.sh", patchPayload), "PostToolUse");
  assertIncludes("save/patch", context, "ASTRA validation FAILED");

  // A declared analysis's own astra.yaml triggers the same whole-tree run.
  context = parsedContext(
    "save/declared",
    run(
      "validate-on-save.sh",
      JSON.stringify({
        cwd: project,
        tool_name: "Edit",
        tool_input: { file_path: join(project, "stage", "astra.yaml") },
        tool_response: {},
      }),
    ),
    "PostToolUse",
  );
  assertIncludes("save/declared", context, "ASTRA validation FAILED");

  // Non-ASTRA events → silent, and uvx is never invoked. That includes a
  // pre-0.1 universes/ file: ASTRA 0.1 writes universes in astra.yaml, and
  // nothing reads that folder any more.
  for (const file of ["README.md", join("universes", "baseline.yaml")]) {
    const before = uvxCalls().length;
    assertSilent(
      `save/silent ${file}`,
      run(
        "validate-on-save.sh",
        JSON.stringify({
          cwd: project,
          tool_name: "Write",
          tool_input: { file_path: join(project, file) },
          tool_response: {},
        }),
      ),
      before,
    );
  }

  // Payload mentions astra.yaml, but the session dir has no spec → silent
  // (the mention was incidental, e.g. docs content), and no uvx run.
  const noProject = join(scratch, "no-project");
  mkdirSync(noProject);
  let before = uvxCalls().length;
  assertSilent(
    "save/no-project",
    run(
      "validate-on-save.sh",
      JSON.stringify({
        cwd: noProject,
        tool_name: "Write",
        tool_input: { file_path: join(noProject, "README.md"), content: "see astra.yaml docs" },
        tool_response: {},
      }),
      {},
      noProject,
    ),
    before,
  );

  // --- validate-on-save: shell edits (tool Bash) ---------------------------
  // Codex reports every shell command as tool `Bash`, and agents edit with
  // `printf >> astra.yaml`. A Bash event validates only when the content of
  // the files astra validate reads changed since the last validation, so a
  // `cat astra.yaml` does not re-validate. The state lives in a private
  // per-user folder under $TMPDIR, pointed into the scratch area, keyed by
  // the harness's session id from the payload.
  const stateDir = join(scratch, "state-tmp");
  mkdirSync(stateDir);
  const bashEnv = { TMPDIR: stateDir };
  const SESSION = "0b9e4c1a-7d2f-4e6a-9c3b-5f8d2a1e6c47";
  const bashPayload = (command, session_id = SESSION) =>
    JSON.stringify({ session_id, cwd: project, tool_name: "Bash", tool_input: { command }, tool_response: {} });

  // First shell event that mentions astra.yaml, no stored state → validates.
  before = uvxCalls().length;
  context = parsedContext(
    "bash/first",
    run("validate-on-save.sh", bashPayload("printf '# x\\n' >> astra.yaml"), bashEnv),
    "PostToolUse",
  );
  assertIncludes("bash/first", context, "ASTRA validation FAILED");
  if (uvxCalls().length !== before + 1) throw new Error("bash/first: expected exactly one uvx call");

  // Same content, a read → silent, and uvx is never invoked.
  before = uvxCalls().length;
  assertSilent("bash/unchanged", run("validate-on-save.sh", bashPayload("cat astra.yaml"), bashEnv), before);

  // Content changed by a shell edit → validates again, exactly once.
  writeFileSync(join(project, "astra.yaml"), SPEC + "# edited by shell\n");
  before = uvxCalls().length;
  context = parsedContext(
    "bash/changed",
    run("validate-on-save.sh", bashPayload("printf '# edited\\n' >> astra.yaml"), { ...bashEnv, FAKE_UVX_RC: "0" }),
    "PostToolUse",
  );
  assertIncludes("bash/changed", context, "ASTRA validation passed");
  if (uvxCalls().length !== before + 1) throw new Error("bash/changed: expected exactly one uvx call");

  // Shell command that never mentions an ASTRA file → silent.
  before = uvxCalls().length;
  assertSilent("bash/unrelated", run("validate-on-save.sh", bashPayload("ls -la"), bashEnv), before);

  // Write still validates on unchanged content: the gate is for Bash only.
  before = uvxCalls().length;
  parsedContext("bash/write-unchanged", run("validate-on-save.sh", writePayload, bashEnv), "PostToolUse");
  if (uvxCalls().length !== before + 1) throw new Error("bash/write-unchanged: Write must always validate");

  // A toolchain failure stores no state, so the next shell event retries.
  writeFileSync(join(project, "astra.yaml"), SPEC + "# toolchain retry\n");
  run("validate-on-save.sh", bashPayload("printf '# y\\n' >> astra.yaml"), { ...bashEnv, FAKE_UVX_GARBAGE: "1" });
  before = uvxCalls().length;
  parsedContext("bash/retry", run("validate-on-save.sh", bashPayload("cat astra.yaml"), bashEnv), "PostToolUse");
  if (uvxCalls().length !== before + 1) throw new Error("bash/retry: a failed toolchain run must not store state");

  // The state folder is private, and a symlinked state file is never written.
  const mode = statSync(join(stateDir, STATE)).mode & 0o777;
  if (POSIX && mode !== 0o700) throw new Error(`bash/private: state folder mode is ${mode.toString(8)}, expected 700`);
  if (POSIX) {
  const victim = join(scratch, "victim.txt");
  writeFileSync(victim, "untouched\n");
  for (const f of readdirSync(join(stateDir, STATE))) rmSync(join(stateDir, STATE, f));
  // Point every possible state file name at the victim: find the real name by
  // running once, then replace it with a symlink.
  run("validate-on-save.sh", bashPayload("cat astra.yaml"), bashEnv);
  const [stateName] = readdirSync(join(stateDir, STATE));
  rmSync(join(stateDir, STATE, stateName));
  symlinkSync(victim, join(stateDir, STATE, stateName));
  writeFileSync(join(project, "astra.yaml"), SPEC + "# symlink check\n");
  run("validate-on-save.sh", bashPayload("printf '# z\\n' >> astra.yaml"), bashEnv);
  if (readFileSync(victim, "utf8") !== "untouched\n") throw new Error("bash/symlink: the hook wrote through a symlink");
  rmSync(join(stateDir, STATE, stateName));
  }

  // An existing state folder that others can write is made private again.
  const looseCache = join(scratch, "loose-tmp");
  mkdirSync(join(looseCache, STATE), { recursive: true, mode: 0o777 });
  chmodSync(join(looseCache, STATE), 0o777);
  run("validate-on-save.sh", bashPayload("cat astra.yaml"), { TMPDIR: looseCache });
  const looseMode = statSync(join(looseCache, STATE)).mode & 0o777;
  if (POSIX && looseMode !== 0o700) throw new Error(`bash/loose-folder: mode is ${looseMode.toString(8)}, expected 700`);

  // No usable state folder (here TMPDIR is a file) → the gate is off,
  // so every shell event that mentions astra.yaml validates.
  const notADir = join(scratch, "not-a-dir");
  writeFileSync(notADir, "");
  for (const label of ["bash/no-folder-1", "bash/no-folder-2"]) {
    before = uvxCalls().length;
    parsedContext(label, run("validate-on-save.sh", bashPayload("cat astra.yaml"), { TMPDIR: notADir }), "PostToolUse");
    if (uvxCalls().length !== before + 1) throw new Error(`${label}: expected a validation when the state folder is unusable`);
  }

  // SessionStart records the spec as the session found it, so a shell READ
  // before any edit stays silent (it used to inject "validation passed").
  writeFileSync(join(project, "astra.yaml"), SPEC + "# new session\n");
  const startPayload = (session_id) => JSON.stringify({ session_id, cwd: project, hook_event_name: "SessionStart", source: "startup" });
  run("astra-session-start.sh", startPayload(SESSION), { ...bashEnv, FAKE_UVX_RC: "0" });
  before = uvxCalls().length;
  assertSilent("bash/after-session-start", run("validate-on-save.sh", bashPayload("cat astra.yaml"), bashEnv), before);

  // Two agents on one project keep separate state. Agent B starts, agent A
  // then edits astra.yaml and validates; B's next shell read must still
  // validate, because B has not seen that edit validated.
  const OTHER = "6f1d3b2e-8a4c-4b9d-a2e7-3c5f9e1b7d08";
  writeFileSync(join(project, "astra.yaml"), SPEC + "# two agents\n");
  run("astra-session-start.sh", startPayload(OTHER), { ...bashEnv, FAKE_UVX_RC: "0" });
  writeFileSync(join(project, "astra.yaml"), SPEC + "# edited by agent A\n");
  run("validate-on-save.sh", bashPayload("printf '# a\\n' >> astra.yaml"), bashEnv);
  before = uvxCalls().length;
  parsedContext("bash/other-session", run("validate-on-save.sh", bashPayload("cat astra.yaml", OTHER), bashEnv), "PostToolUse");
  if (uvxCalls().length !== before + 1)
    throw new Error("bash/other-session: another session's validation must not silence this session");
  for (const id of [SESSION, OTHER])
    if (!existsSync(join(stateDir, STATE, `validated-${id}`)))
      throw new Error(`bash/other-session: no state file named validated-${id}`);

  // The checksum covers every astra.yaml that `astra validate` can read, not
  // only ./astra.yaml. With no FILE, astra validates each analysis it finds
  // under the session directory (it does not enter hidden folders,
  // node_modules, venv, __pycache__ or results), and the analysis at the top
  // of the git repository, which reads its sub-analyses by address anywhere
  // in the repository. A shell edit to any of them must validate; one in a
  // folder astra never enters must not.
  const expectValidation = (label, command, cwd = project) => {
    const before = uvxCalls().length;
    parsedContext(label, run("validate-on-save.sh", bashPayload(command), bashEnv, cwd), "PostToolUse");
    if (uvxCalls().length !== before + 1) throw new Error(`${label}: expected exactly one validation`);
  };
  const expectSilence = (label, command, cwd = project) =>
    assertSilent(label, run("validate-on-save.sh", bashPayload(command), bashEnv, cwd), uvxCalls().length);
  const stageSpec = join(project, "stage", "astra.yaml");
  mkdirSync(join(project, "stage", "deeper"), { recursive: true });
  writeFileSync(stageSpec, SPEC);
  expectValidation("bash/nested-new", "cat > stage/astra.yaml");
  expectSilence("bash/nested-read", "cat stage/astra.yaml");
  writeFileSync(stageSpec, SPEC + "# edited by shell\n");
  expectValidation("bash/nested-edit", "printf '# edited\\n' >> stage/astra.yaml");
  writeFileSync(join(project, "stage", "deeper", "astra.yaml"), SPEC);
  expectValidation("bash/nested-deeper", "cat > stage/deeper/astra.yaml");
  rmSync(join(project, "stage", "deeper", "astra.yaml"));
  expectValidation("bash/nested-removed", "rm stage/deeper/astra.yaml");

  // Moving bytes from one analysis's astra.yaml to another's is a change,
  // even though the concatenated content is the same.
  writeFileSync(join(project, "astra.yaml"), SPEC + "# AB\n");
  writeFileSync(stageSpec, SPEC);
  expectValidation("bash/redistribute-setup", "cat > astra.yaml");
  writeFileSync(join(project, "astra.yaml"), SPEC + "# A");
  writeFileSync(stageSpec, "B\n" + SPEC);
  expectValidation("bash/redistribute", "cat > stage/astra.yaml");

  // Folders astra never enters: a change there validates nothing.
  for (const dir of [".hidden", "node_modules", "venv", "__pycache__", "results"]) {
    mkdirSync(join(project, dir, "x"), { recursive: true });
    writeFileSync(join(project, dir, "x", "astra.yaml"), "vendored: true\n");
    expectSilence(`bash/skipped ${dir}`, `cat > ${dir}/x/astra.yaml`);
    rmSync(join(project, dir), { recursive: true });
  }

  // A folder symlink is not entered (astra does not follow one either), so
  // a link back up the tree cannot make the walk loop.
  if (POSIX) {
    symlinkSync(project, join(project, "stage", "loop"));
    expectSilence("bash/symlink-loop", "cat stage/astra.yaml");
    rmSync(join(project, "stage", "loop"));
  }
  rmSync(join(project, "stage"), { recursive: true });
  expectValidation("bash/nested-gone", "rm -r stage # astra.yaml");

  // A session that starts in a sub-analysis of a git repository: astra
  // validates the analysis at the repository's top, which reads every
  // sub-analysis it declares, so a shell edit to the top's astra.yaml or to a
  // sibling sub-analysis's must validate too.
  const repo = join(scratch, "repo");
  for (const dir of ["stage", "other"]) mkdirSync(join(repo, dir), { recursive: true });
  for (const f of ["astra.yaml", join("stage", "astra.yaml"), join("other", "astra.yaml")])
    writeFileSync(join(repo, f), SPEC);
  const git = spawnSync("git", ["init", "-q", repo], { encoding: "utf8" });
  if (git.status !== 0) throw new Error(`bash/repo: git init failed ${git.error ?? ""}\n${git.stderr}`);
  const inStage = join(repo, "stage");
  expectValidation("bash/repo-first", "cat astra.yaml", inStage);
  expectSilence("bash/repo-read", "cat ../astra.yaml", inStage);
  writeFileSync(join(repo, "astra.yaml"), SPEC + "# top edited\n");
  expectValidation("bash/repo-top", "printf '# top\\n' >> ../astra.yaml", inStage);
  writeFileSync(join(repo, "other", "astra.yaml"), SPEC + "# sibling edited\n");
  expectValidation("bash/repo-sibling", "printf '# sibling\\n' >> ../other/astra.yaml", inStage);
  expectSilence("bash/repo-then-silent", "cat ../other/astra.yaml", inStage);

  // No usable session id → the gate is off, so a shell read validates every
  // time and no state file is written: missing, empty, a path-like value,
  // or two different session_id keys in one payload (one inside tool_input).
  const noSession = [
    ["bash/no-session", JSON.stringify({ cwd: project, tool_name: "Bash", tool_input: { command: "cat astra.yaml" } })],
    ["bash/empty-session", bashPayload("cat astra.yaml", "")],
    ["bash/path-session", bashPayload("cat astra.yaml", "../escape")],
    ["bash/two-sessions", JSON.stringify({ session_id: SESSION, tool_name: "Bash", tool_input: { session_id: OTHER, command: "cat astra.yaml" } })],
  ];
  const statesBefore = readdirSync(join(stateDir, STATE)).sort().join();
  for (const [label, payload] of noSession)
    for (const round of [1, 2]) {
      before = uvxCalls().length;
      parsedContext(`${label}-${round}`, run("validate-on-save.sh", payload, { ...bashEnv, FAKE_UVX_RC: "0" }), "PostToolUse");
      if (uvxCalls().length !== before + 1) throw new Error(`${label}-${round}: expected a validation with no usable session id`);
    }
  if (readdirSync(join(stateDir, STATE)).sort().join() !== statesBefore)
    throw new Error("bash/no-session: a state file was written without a usable session id");
  if (existsSync(join(stateDir, "escape")) || existsSync(join(scratch, "escape")))
    throw new Error("bash/path-session: a path-like session id escaped the state folder");

  // The OS may clear the temp folder mid-session (sessions run for weeks).
  // A missing state file, or a missing state folder, just means one more
  // validation, which saves the checksum again; no error, then silence.
  for (const [label, clear] of [
    ["bash/state-file-cleared", () => rmSync(join(stateDir, STATE, `validated-${SESSION}`))],
    ["bash/state-folder-cleared", () => rmSync(join(stateDir, STATE), { recursive: true })],
  ]) {
    run("validate-on-save.sh", bashPayload("cat astra.yaml"), bashEnv); // state matches now
    clear();
    before = uvxCalls().length;
    parsedContext(label, run("validate-on-save.sh", bashPayload("cat astra.yaml"), bashEnv), "PostToolUse");
    if (uvxCalls().length !== before + 1) throw new Error(`${label}: expected one validation after the OS cleared state`);
    if (!existsSync(join(stateDir, STATE, `validated-${SESSION}`))) throw new Error(`${label}: state was not saved again`);
    before = uvxCalls().length;
    assertSilent(`${label}/then-silent`, run("validate-on-save.sh", bashPayload("cat astra.yaml"), bashEnv), before);
  }

  // --- session-end ----------------------------------------------------------
  // SessionEnd removes this session's state file and nothing else, prints
  // nothing, and never runs astra.
  const endPayload = (session_id) => JSON.stringify({ session_id, cwd: project, hook_event_name: "SessionEnd", reason: "other" });
  run("astra-session-start.sh", startPayload(OTHER), { ...bashEnv, FAKE_UVX_RC: "0" });
  if (!existsSync(join(stateDir, STATE, `validated-${OTHER}`))) throw new Error("session-end: setup has no state for the other session");
  before = uvxCalls().length;
  assertSilent("session-end/removes", run("astra-session-end.sh", endPayload(SESSION), bashEnv), before);
  if (existsSync(join(stateDir, STATE, `validated-${SESSION}`))) throw new Error("session-end/removes: this session's state file is still there");
  if (!existsSync(join(stateDir, STATE, `validated-${OTHER}`))) throw new Error("session-end/removes: another session's state file was removed");
  // Already gone, no session id, a path-like id, or no ASTRA project → silent,
  // exit 0, and the other session's file stays.
  for (const [label, payload, cwd] of [
    ["session-end/already-gone", endPayload(SESSION), project],
    ["session-end/no-session", JSON.stringify({ cwd: project, hook_event_name: "SessionEnd" }), project],
    ["session-end/path-session", endPayload(`../${STATE}/validated-${OTHER}`), project],
    ["session-end/elsewhere", endPayload(OTHER), scratch],
  ]) {
    before = uvxCalls().length;
    assertSilent(label, run("astra-session-end.sh", payload, bashEnv, cwd), before);
    if (!existsSync(join(stateDir, STATE, `validated-${OTHER}`))) throw new Error(`${label}: another session's state file was removed`);
  }
  // After SessionEnd, the same session (resumed) validates its next shell
  // read again, then is silent.
  run("astra-session-end.sh", endPayload(OTHER), bashEnv);
  before = uvxCalls().length;
  parsedContext("session-end/resume", run("validate-on-save.sh", bashPayload("cat astra.yaml", OTHER), bashEnv), "PostToolUse");
  if (uvxCalls().length !== before + 1) throw new Error("session-end/resume: expected one validation after the state file was removed");

  // All three scripts must take the checksum and state file name from the one
  // shared file, or the baseline never matches: each sources astra-state.sh
  // and none defines its own copy.
  for (const f of ["validate-on-save.sh", "astra-session-start.sh", "astra-session-end.sh"]) {
    const src = readFileSync(join(SCRIPTS, f), "utf8");
    if (!src.includes('\n. "$(dirname "$0")/astra-state.sh"\n'))
      throw new Error(`bash/shared-state: ${f} does not source astra-state.sh`);
    if (src.includes("state_now=$("))
      throw new Error(`bash/shared-state: ${f} defines its own checksum instead of sourcing astra-state.sh`);
  }

  writeFileSync(join(project, "astra.yaml"), SPEC);

  // --- session-start ------------------------------------------------------
  // Healthy toolchain → primer with the spliced `astra info` summary.
  context = parsedContext(
    "session/primer",
    run("astra-session-start.sh", "{}", { FAKE_UVX_RC: "0" }),
    "SessionStart",
  );
  assertIncludes("session/primer", context, "ASTRA project — spec at ./astra.yaml");
  assertReport("session/primer", context);
  assertIncludes("session/primer", context, "Activate the astra skill");
  assertExcludes("session/primer", context, "predates ASTRA 0.1");
  assertIncludes("session/primer uvx args", uvxCalls().at(-1), " info");

  // An analysis that breaks a rule → its report, said to be one.
  context = parsedContext(
    "session/invalid",
    run("astra-session-start.sh", "{}", { FAKE_UVX_RC: "1" }),
    "SessionStart",
  );
  assertIncludes("session/invalid", context, "does not validate");
  assertReport("session/invalid", context);

  // Toolchain failure → degraded message, still valid JSON.
  context = parsedContext(
    "session/toolchain",
    run("astra-session-start.sh", "{}", { FAKE_UVX_GARBAGE: "1" }),
    "SessionStart",
  );
  assertIncludes("session/toolchain", context, "Could not run `astra info`");

  // A spec written before ASTRA 0.1 → said to be unread, whatever astra then
  // says about it.
  writeFileSync(join(project, "astra.yaml"), LEGACY_SPEC);
  context = parsedContext(
    "session/legacy",
    run("astra-session-start.sh", "{}", { FAKE_UVX_RC: "1" }),
    "SessionStart",
  );
  assertIncludes("session/legacy", context, "predates ASTRA 0.1");
  // The astra plugin names no upgrade path: that is the lightcone plugin's.
  assertExcludes("session/legacy", context, "upgrad");
  writeFileSync(join(project, "astra.yaml"), SPEC);

  // Outside an ASTRA project → silent.
  before = uvxCalls().length;
  assertSilent("session/elsewhere", run("astra-session-start.sh", "{}", {}, scratch), before);

  console.log("✓ ASTRA hook shims: prefilter, uvx delegation, and report splicing all behave.");

  // --- lightcone engine preflight -----------------------------------------
  // The PACKAGED copy is under test, not the canonical one: the version floor
  // arrives by pin substitution, so only the packaged script carries a real
  // number to compare against. `npm test` fails on drift between the two, so
  // testing the generated copy still tests the source.
  //
  // Versions are chosen relative to the floor without arithmetic: 0.0.1 is
  // below any floor, 999.0.0 above any, and "<floor>.dev1" is the floor's own
  // pre-release — the case `sort -V` gets backwards.
  // The canonical script carries the `lightcone-cli==x.y.z` placeholder, so
  // substituting a floor here is exactly what the build does — which lets the
  // cases below pin a floor of their own (an rc floor orders differently from
  // a release one) instead of being hostage to whatever the repo pins today.
  const lcSource = readFileSync(
    join(ROOT, "src/hooks/lightcone/scripts/lightcone-session-start.sh"),
    "utf8",
  );
  const floor = JSON.parse(readFileSync(join(ROOT, "skills.config.json"), "utf8")).plugins.find(
    (p) => p.name === "lightcone",
  ).tools["lightcone-cli"];
  const scriptWithFloor = (v) => {
    const path = join(scratch, `lc-hook-${v.replaceAll(/[^\w.]/g, "_")}.sh`);
    writeFileSync(path, lcSource.replaceAll("lightcone-cli==x.y.z", `lightcone-cli==${v}`));
    return path;
  };
  const lcBin = join(scratch, "lc-bin");
  mkdirSync(lcBin);
  const lcPath = join(lcBin, "lc");
  // The ambient PATH (bash, sort, head, ... wherever this OS keeps them) with
  // the fake `lc` first, and every real `lc` hidden: the "not installed"
  // cases remove the fake and must then find no lc at all.
  // Hiding must change nothing else. A real lc can share its folder with the
  // tools the hook needs (a system install into /usr/bin sits next to sort
  // and head), so dropping that folder would leave precedes() unable to order
  // versions, and an old lc would read as ready. A folder that holds lc is
  // instead replaced, in place, by a mirror that links every entry but lc.
  // Windows also resolves lc.exe/.cmd/... (PATHEXT); bash runs a bare `lc`
  // script there too, so both forms count. Names compare in lower case, as a
  // case-insensitive disk (Windows, macOS) does.
  const lcNames = new Set(
    ["", ...(process.env.PATHEXT ?? "").split(";").filter(Boolean)].map((e) => `lc${e}`.toLowerCase()),
  );
  let mirrors = 0;
  const pathWithoutLc = (path) =>
    path
      .split(delimiter)
      .filter(Boolean)
      .map((dir) => {
        if (![...lcNames].some((n) => existsSync(join(dir, n)))) return dir;
        const mirror = join(scratch, `path-mirror-${mirrors++}`);
        mkdirSync(mirror);
        for (const name of readdirSync(dir)) {
          const target = join(dir, name);
          // Folders and dead links run nothing, so they need no mirror entry.
          if (lcNames.has(name.toLowerCase()) || !statSync(target, { throwIfNoEntry: false })?.isFile()) continue;
          try {
            symlinkSync(target, join(mirror, name));
          } catch (e) {
            // Windows refuses symlinks without Developer Mode or admin rights.
            if (e.code !== "EPERM") throw e;
            copyFileSync(target, join(mirror, name));
          }
        }
        return mirror;
      });
  const lcEnvPath = [lcBin, ...pathWithoutLc(process.env.PATH ?? "")].join(delimiter);

  // Prove that with a folder that holds lc AND the hook's other tools: lc is
  // gone, while sort and head still resolve to that folder, not to copies
  // further down the PATH.
  {
    const shared = join(scratch, "shared-bin");
    mkdirSync(shared);
    for (const name of ["lc", "sort", "head"])
      writeFileSync(join(shared, name), `#!/bin/sh\necho shared-${name}\n`, { mode: 0o755 });
    const r = spawnSync("bash", ["-c", "command -v lc || echo no-lc; sort; head"], {
      encoding: "utf8",
      input: "",
      env: { PATH: pathWithoutLc([shared, process.env.PATH ?? ""].join(delimiter)).join(delimiter) },
    });
    if (r.stdout !== "no-lc\nshared-sort\nshared-head\n")
      throw new Error(`lc/hide-only-lc: hiding lc also hid its neighbours ${r.error ?? ""}\n${r.stdout}${r.stderr}`);
  }

  // No ...process.env: a real CI= or CLAUDE_CODE_ENTRYPOINT= in the ambient
  // environment would otherwise decide the mode these cases are asserting.
  function runLc({
    version,
    env = {},
    cwd = project,
    lcScript = scriptWithFloor(floor),
  } = {}) {
    if (version === undefined) rmSync(lcPath, { force: true });
    else if (version === "broken") writeFileSync(lcPath, "#!/bin/sh\nexit 127\n", { mode: 0o755 });
    // Single-quoted in sh so a version carrying " or \ reaches the hook
    // intact instead of being eaten by the fake's own quoting.
    else
      writeFileSync(lcPath, `#!/bin/sh\nprintf '%s\\n' 'lc, version ${version}'\n`, {
        mode: 0o755,
      });
    const r = spawnSync("bash", [lcScript], {
      cwd,
      encoding: "utf8",
      input: "{}",
      env: { PATH: lcEnvPath, ...env },
    });
    if (r.status !== 0)
      throw new Error(`lightcone hook: exited ${r.status} ${r.error ?? ""}\n${r.stdout}${r.stderr}`);
    return r.stdout;
  }
  const lcContext = (label, opts) => parsedContext(label, runLc(opts), "SessionStart");
  const TUI = { CLAUDE_CODE_ENTRYPOINT: "cli" };
  const HEADLESS = { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" };

  // Outside a Lightcone project the engine is still checked — the skill's
  // first job is often to create a project from nothing.
  const elsewhereAbsent = parsedContext(
    "lc/elsewhere-absent",
    runLc({ cwd: scratch, env: TUI }),
    "SessionStart",
  );
  assertIncludes("lc/elsewhere-absent", elsewhereAbsent, "no astra.yaml");
  assertIncludes("lc/elsewhere-absent", elsewhereAbsent, "is not installed");
  assertIncludes("lc/elsewhere-absent", elsewhereAbsent, "lc init");

  // The all-clear is phrased identically in and out of a project, because
  // the skill matches on that sentence to skip its own `lc --version`.
  // Silence would be indistinguishable from a hook that never ran.
  for (const [label, cwdArg] of [
    ["lc/ok-signal-in-project", project],
    ["lc/ok-signal-elsewhere", scratch],
  ])
    assertIncludes(
      label,
      parsedContext(label, runLc({ version: floor, cwd: cwdArg, env: TUI }), "SessionStart"),
      `Lightcone CLI ready: lc ${floor}`,
    );

  // …and no *other* state may carry that sentence, or the skill would skip
  // a check it needed to run.
  for (const [label, opts] of [
    ["lc/no-false-ok-absent", {}],
    ["lc/no-false-ok-broken", { version: "broken" }],
    ["lc/no-false-ok-old", { version: "0.0.1" }],
  ]) {
    const ctx = parsedContext(label, runLc({ ...opts, env: TUI }), "SessionStart");
    if (ctx.includes("Lightcone CLI ready"))
      throw new Error(`${label}: emitted the all-clear for an unusable engine\n${ctx}`);
  }

  // Engine state.
  assertIncludes("lc/absent", lcContext("lc/absent", { env: TUI }), "is not installed");
  assertIncludes("lc/broken", lcContext("lc/broken", { version: "broken", env: TUI }), "not the Lightcone CLI");
  assertIncludes("lc/old", lcContext("lc/old", { version: "0.0.1", env: TUI }), `older than the ${floor}`);
  assertIncludes("lc/ready", lcContext("lc/ready", { version: floor, env: TUI }), "Lightcone CLI ready");
  assertIncludes("lc/newer", lcContext("lc/newer", { version: "999.0.0", env: TUI }), "Lightcone CLI ready");
  // In a project, the context names the skill for each kind of ask: Codex
  // lists skills by name only, and the astra hook names its own skill too.
  const ready = lcContext("lc/ready-routing", { version: floor, env: TUI });
  assertIncludes("lc/ready-routing", ready, "Activate the lightcone skill to work on this project");
  assertIncludes("lc/ready-routing", ready, "the astra skill for the ASTRA format itself");
  // The whole astra scope, from the astra skill's own description, so a
  // later edit cannot drop one and send that ask to the lightcone skill.
  for (const topic of ["astra.yaml", "universes", "declared analyses", "evidence", "how results stand against their records"])
    assertIncludes("lc/ready-routing", ready.slice(ready.indexOf("the astra skill")), topic);
  assertIncludes("lc/ready-routing", ready, "the feedback skill to report a bug");

  // PEP 440 ordering, which `sort -V` gets backwards: every pre-release of the
  // floor precedes it, and a release candidate floor is satisfied by the
  // release it led to. Each case names the floor it is judged against.
  const ordering = [
    // [floor, installed, satisfies the floor?]
    ["0.5.0", "0.5.0.dev1+gabc123", false],
    ["0.5.0", "0.5.0rc1", false],
    ["0.5.0", "0.5.0a1", false],
    ["0.5.0", "0.5.0b9", false],
    ["0.5.0", "0.5.0", true],
    ["0.5.0", "0.5.1rc1", true], // a later release line, still ahead of 0.5.0
    ["0.5.0rc1", "0.5.0rc1", true],
    ["0.5.0rc1", "0.5.0", true], // the release the candidate led to
    ["0.5.0rc1", "0.5.0rc2", true],
    ["0.5.0rc2", "0.5.0rc1", false],
    ["0.5.0rc1", "0.5.0rc1.dev2+gabc", false], // a dev build of the candidate
    ["0.5.0rc1", "0.4.9", false],
    // A bare .dev build carries no pre-release segment, and still precedes
    // every pre-release of its own version.
    ["0.5.0a1", "0.5.0.dev1", false],
    ["0.5.0.dev1", "0.5.0a1", true],
  ];
  for (const [floorV, installed, ok] of ordering) {
    const label = `lc/order ${installed} vs floor ${floorV}`;
    const ctx = parsedContext(
      label,
      runLc({ version: installed, env: TUI, lcScript: scriptWithFloor(floorV) }),
      "SessionStart",
    );
    assertIncludes(label, ctx, ok ? "Lightcone CLI ready" : `older than the ${floorV}`);
  }

  // Mode: ask where a person is, act where none can be, and default to
  // asking when the launcher is unrecognized.
  assertIncludes("lc/tui", lcContext("lc/tui", { env: TUI }), "Ask the user");
  assertIncludes("lc/headless", lcContext("lc/headless", { env: HEADLESS }), "No one can be asked");
  assertIncludes("lc/ci", lcContext("lc/ci", { env: { ...TUI, CI: "true" } }), "No one can be asked");
  assertIncludes("lc/unknown-harness", lcContext("lc/unknown-harness", { env: {} }), "Ask the user");

  // A project whose spec predates ASTRA 0.1 is pointed at the upgrade
  // reference before anything runs; a 0.1 spec is not.
  writeFileSync(join(project, "astra.yaml"), LEGACY_SPEC);
  assertIncludes(
    "lc/legacy-spec",
    lcContext("lc/legacy-spec", { version: floor, env: TUI }),
    "activate the migrate-project skill",
  );
  // The upgrade script is named as the way to do it, whatever lc has.
  assertIncludes(
    "lc/legacy-spec-script",
    lcContext("lc/legacy-spec-script", { version: floor, env: TUI }),
    "scripts/upgrade.py begin` converts the project",
  );
  // Between `begin` and `finalize` the session resumes the upgrade, whether
  // the spec is converted yet or not.
  mkdirSync(join(project, ".lightcone"), { recursive: true });
  writeFileSync(join(project, ".lightcone", "upgrade.json"), "{}\n");
  for (const [label, spec] of [
    ["lc/upgrade-in-progress-legacy", LEGACY_SPEC],
    ["lc/upgrade-in-progress-converted", SPEC],
  ]) {
    writeFileSync(join(project, "astra.yaml"), spec);
    assertIncludes(
      label,
      lcContext(label, { version: floor, env: TUI }),
      "never run `begin` again",
    );
  }
  rmSync(join(project, ".lightcone"), { recursive: true, force: true });
  writeFileSync(join(project, "astra.yaml"), SPEC);
  assertExcludes(
    "lc/current-spec",
    lcContext("lc/current-spec", { version: floor, env: TUI }),
    "predates ASTRA 0.1",
  );

  // A foreign `lc` whose version carries JSON metacharacters must not break
  // the envelope — parsedContext throws if the line no longer parses.
  lcContext("lc/hostile-version", { version: '1.0"x\\y', env: TUI });

  console.log("✓ lightcone preflight: engine states, version floor, and ask/act mode all behave.");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
