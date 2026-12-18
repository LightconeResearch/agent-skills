#!/usr/bin/env node
// Bump the patch version of each plugin whose generated plugins/<name>/ dir
// changed since its version was last set. The version-bump workflow runs this
// on every push to preview, so PRs never touch a version.
//
// Usage: node scripts/bump-versions.mjs [--dry-run]
//
// The check reads only committed history, never what changed in one push: for
// each plugin it walks the first-parent chain of HEAD (the states the branch
// itself has held) back to where the plugin's current version was set, and
// bumps if plugins/<name>/ differs between that commit and HEAD. So the result
// does not depend on which pushes a workflow run saw. Several merges behind one
// run (GitHub cancels a pending run when a newer one queues) still give one
// bump, a second run gives none, and a version a PR sets on purpose (say, for
// a release) is kept until the plugin changes again.
//
// It edits skills.config.json only. Run `npm run build` afterwards to carry the
// new versions into the generated manifests.
//
// stdout: one "<plugin> <old> <new>" line per bumped plugin, nothing else.
// stderr: what it decided for each plugin, and why.

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.mjs";

const CONFIG = "skills.config.json";
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

const args = process.argv.slice(2);
const unknown = args.filter((a) => a !== "--dry-run");
if (unknown.length) {
  console.error(`unknown argument(s): ${unknown.join(" ")}\nusage: node scripts/bump-versions.mjs [--dry-run]`);
  process.exit(2);
}
const dryRun = args.includes("--dry-run");

const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// A shallow clone ends the first-parent chain early: the walk would take the
// shallow boundary for the commit that set a version and could miss a change.
if (git("rev-parse", "--is-shallow-repository") === "true")
  throw new Error("this clone is shallow; the version check needs full history (checkout with fetch-depth: 0)");

// The script decides from HEAD, so the file it rewrites must be HEAD's.
if (git("status", "--porcelain", "--", CONFIG) !== "")
  throw new Error(`${CONFIG} has uncommitted changes; commit or discard them first`);

const configText = new Map(); // blob id -> parsed config, shared across commits
function configAt(commit) {
  const path = `${commit}:${CONFIG}`;
  if (spawnSync("git", ["cat-file", "-e", path], { cwd: ROOT }).status !== 0) return null; // no config at that commit
  const blob = git("rev-parse", path);
  if (!configText.has(blob)) configText.set(blob, JSON.parse(git("cat-file", "blob", blob)));
  return configText.get(blob);
}
const versionAt = (commit, name) => configAt(commit)?.plugins?.find((p) => p.name === name)?.version;

/** Newest-first first-parent chain from HEAD: every state this branch has held. */
const chain = git("rev-list", "--first-parent", "HEAD").split("\n");

/** The oldest commit of the unbroken run, back from HEAD, that carries `version`. */
function versionSetAt(name, version) {
  let since = chain[0];
  for (const commit of chain) {
    if (versionAt(commit, name) !== version) break;
    since = commit;
  }
  return since;
}

function dirChanged(from, to, dir) {
  const r = spawnSync("git", ["diff", "--quiet", from, to, "--", dir], { cwd: ROOT, encoding: "utf8" });
  if (r.status === 0) return false;
  if (r.status === 1) return true;
  throw new Error(`git diff ${from} ${to} -- ${dir} failed: ${r.stderr || r.error}`);
}

const head = chain[0];
const text = readFileSync(join(ROOT, CONFIG), "utf8");
const config = JSON.parse(text);
const bumped = [];

for (const plugin of config.plugins) {
  const { name, version } = plugin;
  const m = SEMVER_RE.exec(version || "");
  if (!m) throw new Error(`plugin "${name}": version "${version}" is not x.y.z`);
  const since = versionSetAt(name, version);
  const dir = `plugins/${name}/`;
  if (!dirChanged(since, head, dir)) {
    console.error(`${name} ${version}: ${dir} unchanged since ${since.slice(0, 7)} set this version`);
    continue;
  }
  const next = `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
  console.error(`${name} ${version} -> ${next}: ${dir} changed since ${since.slice(0, 7)} set ${version}`);
  plugin.version = next;
  bumped.push(`${name} ${version} ${next}`);
}

if (bumped.length && !dryRun) writeFileSync(join(ROOT, CONFIG), JSON.stringify(config, null, 2) + "\n");
if (bumped.length) console.log(bumped.join("\n"));
