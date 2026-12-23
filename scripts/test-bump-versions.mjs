#!/usr/bin/env node
// Hermetic tests for scripts/bump-versions.mjs: each case builds a throwaway
// git repo holding a copy of the script, makes the commits a real preview
// branch would see (squash merges, merge commits, bot bumps, releases), and
// checks which plugins the script bumps. No network, no build: the script
// only reads git history and rewrites skills.config.json.

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const scratch = mkdtempSync(join(tmpdir(), "bump-versions-"));
let failures = 0;
let cases = 0;

function sh(cwd, cmd, ...args) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (${r.status}): ${r.stderr}`);
  return r.stdout.trim();
}

/** A repo with two plugins, lightcone bundling astra, as on preview. */
function newRepo(label) {
  const dir = join(scratch, label.replace(/\W+/g, "-"));
  mkdirSync(join(dir, "scripts"), { recursive: true });
  for (const f of ["bump-versions.mjs", "lib.mjs"]) copyFileSync(join(ROOT, "scripts", f), join(dir, "scripts", f));
  const git = (...a) => sh(dir, "git", ...a);
  git("init", "-q", "-b", "preview");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  git("config", "commit.gpgsign", "false");
  const repo = {
    dir,
    git,
    config: () => JSON.parse(readFileSync(join(dir, "skills.config.json"), "utf8")),
    setVersions(versions) {
      const config = {
        plugins: Object.entries(versions).map(([name, version]) => ({ name, version })),
      };
      writeFileSync(join(dir, "skills.config.json"), JSON.stringify(config, null, 2) + "\n");
      // As `npm run build` does: each plugin's own manifest carries its version.
      for (const [name, version] of Object.entries(versions))
        this.write(`plugins/${name}/.claude-plugin/plugin.json`, JSON.stringify({ name, version }) + "\n");
    },
    write(rel, content) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), content);
    },
    commit(msg) {
      git("add", "-A");
      git("commit", "-q", "--allow-empty", "-m", msg);
    },
    /** Run the script; return { status, bumps: { name: [old, new] }, stderr }. */
    bump(...args) {
      const r = spawnSync(process.execPath, [join(dir, "scripts", "bump-versions.mjs"), ...args], {
        cwd: dir,
        encoding: "utf8",
      });
      const bumps = {};
      for (const line of r.stdout.split("\n").filter(Boolean)) {
        const [name, from, to] = line.split(" ");
        bumps[name] = [from, to];
      }
      return { status: r.status, bumps, stderr: r.stderr };
    },
  };
  // The release state every case starts from.
  repo.setVersions({ astra: "0.0.11", lightcone: "0.0.19" });
  repo.write("plugins/astra/skills/astra/SKILL.md", "astra v1\n");
  repo.write("plugins/lightcone/skills/astra/SKILL.md", "astra v1\n");
  repo.write("plugins/lightcone/skills/lightcone/SKILL.md", "lightcone v1\n");
  repo.commit("initial");
  return repo;
}

function check(label, fn) {
  cases++;
  try {
    fn(newRepo(label));
  } catch (e) {
    failures++;
    console.error(`✗ ${label}: ${e.message}`);
  }
}

function expectBumps(result, expected) {
  if (result.status !== 0) throw new Error(`exit ${result.status}: ${result.stderr}`);
  const got = JSON.stringify(result.bumps);
  const want = JSON.stringify(expected);
  if (got !== want) throw new Error(`bumped ${got}, expected ${want}\n${result.stderr}`);
}

/** Commit a bump the way the workflow does, so later runs see it. */
function commitBump(repo) {
  const r = repo.bump();
  if (r.status !== 0) throw new Error(`bump failed: ${r.stderr}`);
  // The real workflow runs `npm run build` here; setVersions does its part.
  repo.setVersions(Object.fromEntries(repo.config().plugins.map((p) => [p.name, p.version])));
  repo.commit("Bump plugin versions");
  return r;
}

check("no plugin change, no bump", (repo) => {
  repo.write("README.md", "docs only\n");
  repo.write("src/skills/astra/SKILL.md", "source only\n");
  repo.commit("Docs (#1)");
  expectBumps(repo.bump(), {});
});

check("a change in one plugin bumps only that plugin", (repo) => {
  repo.write("plugins/lightcone/skills/lightcone/SKILL.md", "lightcone v2\n");
  repo.commit("Lightcone change (#2)");
  expectBumps(repo.bump(), { lightcone: ["0.0.19", "0.0.20"] });
  const config = repo.config();
  if (config.plugins.find((p) => p.name === "astra").version !== "0.0.11") throw new Error("astra version was touched");
});

check("a change in a bundled plugin bumps every plugin that ships it", (repo) => {
  repo.write("plugins/astra/skills/astra/SKILL.md", "astra v2\n");
  repo.write("plugins/lightcone/skills/astra/SKILL.md", "astra v2\n");
  repo.commit("Astra change (#3)");
  expectBumps(repo.bump(), { astra: ["0.0.11", "0.0.12"], lightcone: ["0.0.19", "0.0.20"] });
});

check("a second run after the bump commit bumps nothing (no loop)", (repo) => {
  repo.write("plugins/astra/skills/astra/SKILL.md", "astra v2\n");
  repo.commit("Astra change (#4)");
  commitBump(repo);
  expectBumps(repo.bump(), {});
});

check("several merges behind one run give one bump per plugin", (repo) => {
  // A canceled pending run leaves two merges for the next run to cover.
  repo.write("plugins/lightcone/skills/lightcone/SKILL.md", "lightcone v2\n");
  repo.commit("First merge (#5)");
  repo.write("plugins/lightcone/skills/lightcone/SKILL.md", "lightcone v3\n");
  repo.commit("Second merge (#6)");
  expectBumps(repo.bump(), { lightcone: ["0.0.19", "0.0.20"] });
});

check("a change merged after an earlier bump is bumped again", (repo) => {
  repo.write("plugins/lightcone/skills/lightcone/SKILL.md", "lightcone v2\n");
  repo.commit("First merge (#7)");
  commitBump(repo);
  repo.write("plugins/lightcone/skills/lightcone/SKILL.md", "lightcone v3\n");
  repo.commit("Second merge (#8)");
  expectBumps(repo.bump(), { lightcone: ["0.0.20", "0.0.21"] });
});

check("a version a PR sets on purpose is kept", (repo) => {
  // A release PR sets astra 0.1.0 together with its content change.
  repo.setVersions({ astra: "0.1.0", lightcone: "0.0.19" });
  repo.write("plugins/astra/skills/astra/SKILL.md", "astra 0.1\n");
  repo.commit("Release ASTRA 0.1 (#9)");
  expectBumps(repo.bump(), {});
});

check("a later change after a version set on purpose is bumped", (repo) => {
  repo.setVersions({ astra: "0.1.0", lightcone: "0.0.19" });
  repo.write("plugins/astra/skills/astra/SKILL.md", "astra 0.1\n");
  repo.commit("Release ASTRA 0.1 (#10)");
  repo.write("plugins/astra/skills/astra/SKILL.md", "astra 0.1 fix\n");
  repo.commit("Fix (#11)");
  expectBumps(repo.bump(), { astra: ["0.1.0", "0.1.1"] });
});

check("a merge commit counts as one preview state (first parent only)", (repo) => {
  // On the feature branch the version is set first and the content changes
  // after it, so the feature commit that set the version holds older content.
  // Only the merge commit is a state of preview, and it carries both.
  repo.git("checkout", "-q", "-b", "feature");
  repo.setVersions({ astra: "0.2.0", lightcone: "0.0.19" });
  repo.commit("Set astra 0.2.0");
  repo.write("plugins/astra/skills/astra/SKILL.md", "astra 0.2\n");
  repo.commit("Astra 0.2 content");
  repo.git("checkout", "-q", "preview");
  repo.write("README.md", "meanwhile on preview\n");
  repo.commit("Unrelated (#12)");
  repo.git("merge", "-q", "--no-ff", "-m", "Merge pull request #13", "feature");
  expectBumps(repo.bump(), {});
});

check("a merge commit with a plugin change and no version set bumps once", (repo) => {
  repo.git("checkout", "-q", "-b", "feature");
  repo.write("plugins/lightcone/skills/lightcone/SKILL.md", "lightcone v2\n");
  repo.commit("Lightcone change");
  repo.write("plugins/lightcone/skills/lightcone/SKILL.md", "lightcone v3\n");
  repo.commit("More lightcone");
  repo.git("checkout", "-q", "preview");
  repo.git("merge", "-q", "--no-ff", "-m", "Merge pull request #14", "feature");
  expectBumps(repo.bump(), { lightcone: ["0.0.19", "0.0.20"] });
});

check("a sync merge that keeps preview's content bumps nothing", (repo) => {
  // Release flow: main gets a squash of preview, then main is merged back
  // into preview keeping preview's tree (`-s ours`).
  repo.git("checkout", "-q", "-b", "main");
  repo.write("plugins/astra/skills/astra/SKILL.md", "squashed release\n");
  repo.commit("Release (#15)");
  repo.git("checkout", "-q", "preview");
  repo.git("merge", "-q", "-s", "ours", "-m", "Merge main into preview, keeping preview's content", "main");
  expectBumps(repo.bump(), {});
});

check("a new plugin keeps the version it was added with", (repo) => {
  repo.setVersions({ astra: "0.0.11", lightcone: "0.0.19", extra: "0.1.0" });
  repo.write("plugins/extra/skills/extra/SKILL.md", "extra v1\n");
  repo.commit("Add extra (#16)");
  expectBumps(repo.bump(), {});
  repo.write("plugins/extra/skills/extra/SKILL.md", "extra v2\n");
  repo.commit("Change extra (#17)");
  expectBumps(repo.bump(), { extra: ["0.1.0", "0.1.1"] });
});

// A version changed in a merge is trusted as set on purpose, even an older
// number. CONTRIBUTING.md asks for a number the plugin never had; the script
// does not second-guess it.
check("a version reverted to an older value counts from the revert", (repo) => {
  repo.setVersions({ astra: "0.0.12", lightcone: "0.0.19" });
  repo.commit("Set astra 0.0.12 (#18)");
  repo.write("plugins/astra/skills/astra/SKILL.md", "astra v2\n");
  repo.commit("Astra change (#19)");
  repo.setVersions({ astra: "0.0.11", lightcone: "0.0.19" });
  repo.commit("Revert astra to 0.0.11 (#20)");
  // 0.0.11 is current again only since #20, after which nothing changed.
  expectBumps(repo.bump(), {});
});

check("--dry-run reports the bump and writes nothing", (repo) => {
  repo.write("plugins/astra/skills/astra/SKILL.md", "astra v2\n");
  repo.commit("Astra change (#21)");
  expectBumps(repo.bump("--dry-run"), { astra: ["0.0.11", "0.0.12"] });
  if (repo.git("status", "--porcelain") !== "") throw new Error("--dry-run changed the working tree");
});

check("the config keeps its formatting", (repo) => {
  repo.write("plugins/astra/skills/astra/SKILL.md", "astra v2\n");
  repo.commit("Astra change (#22)");
  expectBumps(repo.bump(), { astra: ["0.0.11", "0.0.12"] });
  const diff = repo.git("diff", "--numstat", "--", "skills.config.json");
  if (diff !== "1\t1\tskills.config.json") throw new Error(`expected a one-line change, got: ${diff}`);
});

// The script rewrites the config with JSON.stringify(_, null, 2). That is a
// one-line diff only while the real file keeps that exact layout.
cases++;
{
  const text = readFileSync(join(ROOT, "skills.config.json"), "utf8");
  if (JSON.stringify(JSON.parse(text), null, 2) + "\n" !== text) {
    failures++;
    console.error("✗ skills.config.json is not in JSON.stringify(_, null, 2) layout, so a bump would reformat it");
  }
}

check("uncommitted config changes are refused", (repo) => {
  repo.setVersions({ astra: "9.9.9", lightcone: "0.0.19" });
  const r = repo.bump();
  if (r.status === 0 || !/uncommitted changes/.test(r.stderr)) throw new Error(`expected a refusal, got exit ${r.status}: ${r.stderr}`);
});

check("a non-semver version is refused", (repo) => {
  repo.setVersions({ astra: "0.1", lightcone: "0.0.19" });
  repo.commit("Bad version (#23)");
  const r = repo.bump();
  if (r.status === 0 || !/is not x\.y\.z/.test(r.stderr)) throw new Error(`expected a refusal, got exit ${r.status}: ${r.stderr}`);
});

check("a shallow clone is refused", (repo) => {
  repo.write("plugins/astra/skills/astra/SKILL.md", "astra v2\n");
  repo.commit("Astra change (#24)");
  const shallow = join(scratch, "shallow");
  sh(scratch, "git", "clone", "-q", "--depth", "1", pathToFileURL(repo.dir).href, shallow);
  const r = spawnSync(process.execPath, [join(shallow, "scripts", "bump-versions.mjs")], { cwd: shallow, encoding: "utf8" });
  if (r.status === 0 || !/shallow/.test(r.stderr)) throw new Error(`expected a refusal, got exit ${r.status}: ${r.stderr}`);
});

rmSync(scratch, { recursive: true, force: true });
if (failures) {
  console.error(`✗ bump-versions: ${failures} of ${cases} cases failed.`);
  process.exit(1);
}
console.log(`✓ bump-versions: all ${cases} cases pass (only changed plugins bump, once, and versions set on purpose stay).`);
