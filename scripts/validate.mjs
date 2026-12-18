#!/usr/bin/env node
// Validate skills + confirm the generated files are in sync with the source.
// Usage: npm test   (CI fails on any error below)

import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  ROOT,
  NAME_RE,
  loadModel,
  buildArtifacts,
  closure,
  declaredToolNames,
  pinScanFiles,
  applyPins,
  PIN_PLACEHOLDER,
  UNPINNED_RE,
  escapeRe,
  PIN_SCAN_EXTS,
  SPEC_FIELDS,
} from "./lib.mjs";

const errors = [];
const model = loadModel();
const { config, skills } = model;

// 1. Per-skill frontmatter conforms to the Agent Skills standard.
for (const [dir, s] of Object.entries(skills)) {
  if (!s.name) errors.push(`src/skills/${dir}: missing 'name' in frontmatter`);
  else if (!NAME_RE.test(s.name)) errors.push(`src/skills/${dir}: name "${s.name}" must be lowercase-hyphen`);
  else if (s.name !== dir) errors.push(`src/skills/${dir}: name "${s.name}" must match its directory`);
  if (!s.description) errors.push(`src/skills/${dir}: missing 'description'`);
  else if (s.description.length > 1024) errors.push(`src/skills/${dir}: description exceeds 1024 chars (${s.description.length})`);
  // Only the six fields the Agent Skills spec defines. Claude Code accepts
  // roughly twenty more (`paths`, `argument-hint`, `context`, `model`, …),
  // but two of this repo's three targets — the `npx skills` CLI and the
  // Skills API packaging path — reject an unknown key with a hard error
  // rather than ignoring it. A skill that loads here and fails to package
  // elsewhere is the drift this check exists to catch.
  for (const key of Object.keys(s.frontmatter || {}))
    if (!SPEC_FIELDS.has(key))
      errors.push(
        `src/skills/${dir}: frontmatter key "${key}" is outside the Agent Skills spec ` +
          `(${[...SPEC_FIELDS].join(", ")}) — it would fail packaging for the non-Claude targets`,
      );
}

// 1b. Progressive disclosure holds together: a skill's references/ files are
//     the ones it points at, and they stay one level deep. A reference loads
//     only when the agent reads it, so a pointer to a file that moved is a
//     silent hole rather than an error, and a reference reachable only from
//     another reference tends to be previewed with `head` instead of read.
for (const [dir] of Object.entries(skills)) {
  const refDir = join(ROOT, "src", "skills", dir, "references");
  if (!existsSync(refDir)) continue;
  const onDisk = readdirSync(refDir).filter((f) => f.endsWith(".md"));
  const body = readFileSync(join(ROOT, "src", "skills", dir, "SKILL.md"), "utf8");
  const pointed = new Set([...body.matchAll(/references\/([\w.-]+\.md)/g)].map((m) => m[1]));
  for (const name of pointed)
    if (!onDisk.includes(name))
      errors.push(`src/skills/${dir}/SKILL.md: points at references/${name}, which does not exist`);
  for (const name of onDisk)
    if (!pointed.has(name))
      errors.push(
        `src/skills/${dir}/references/${name}: nothing in SKILL.md points at it — an unreferenced file never loads`,
      );
  for (const name of onDisk) {
    const text = readFileSync(join(refDir, name), "utf8");
    for (const [, target] of text.matchAll(/references\/([\w.-]+\.md)/g)) {
      if (target === name) continue;
      if (!onDisk.includes(target))
        errors.push(`src/skills/${dir}/references/${name}: points at references/${target}, which does not exist`);
    }
  }
}

// 2. Every skill referenced by a plugin exists; plugin names are valid & unique.
const seen = new Set();
const byName = Object.fromEntries(config.plugins.map((p) => [p.name, p]));
for (const p of config.plugins) {
  if (!NAME_RE.test(p.name)) errors.push(`plugin "${p.name}": name must be lowercase-hyphen`);
  if (!/^\d+\.\d+\.\d+$/.test(p.version || ""))
    errors.push(`plugin "${p.name}": missing or non-semver "version" (both harnesses resolve updates from it)`);
  if (seen.has(p.name)) errors.push(`plugin "${p.name}": duplicate plugin name`);
  seen.add(p.name);
  for (const s of p.skills) if (!skills[s]) errors.push(`plugin "${p.name}": references unknown skill "${s}"`);
  for (const d of p.dependencies || []) if (!byName[d]) errors.push(`plugin "${p.name}": unknown dependency "${d}"`);
  for (const r of p.requires || []) if (!byName[r]) errors.push(`plugin "${p.name}": unknown required plugin "${r}"`);
  for (const a of p.agents || []) if (!existsSync(join(ROOT, a))) errors.push(`plugin "${p.name}": missing agent file ${a}`);
  if (p.hooks && !existsSync(join(ROOT, p.hooks))) errors.push(`plugin "${p.name}": missing hooks file ${p.hooks}`);
}

// 3. Tool pins: canonical src/skills/ and src/hooks/ never carry a concrete
//    tool version — they write the literal `@x.y.z` placeholder, and the build
//    substitutes each bundling plugin's pin (its `tools` map in
//    skills.config.json) into the generated skills/ and plugins/ copies. astra-spec is
//    deliberately unpinned (the astra-tools release resolves it), so any spec
//    pin in canonical text is stale by definition.
{
  const toolNames = declaredToolNames(model.config);
  for (const rel of pinScanFiles()) {
    const text = readFileSync(join(ROOT, rel), "utf8");
    // `(?<!\w)`, not `\b`: a scoped npm name (`@lightcone-research/studio`)
    // starts with `@`, where `\b` never matches after a space.
    for (const name of toolNames) {
      for (const [, version] of text.matchAll(new RegExp(`(?<!\\w)${escapeRe(name)}(?:@|==)([\\w.+-]+)`, "g"))) {
        if (version.replace(/\.+$/, "") !== PIN_PLACEHOLDER)
          errors.push(
            `${rel}: pins ${name} ${version} — canonical sources write the @${PIN_PLACEHOLDER} placeholder; the version comes from skills.config.json at build time`,
          );
      }
    }
    if (/\bastra-spec(?:@|==)/.test(text))
      errors.push(`${rel}: pins astra-spec — the spec is not pinned; the astra-tools pin resolves it`);
  }
}

// 4. Generated files match what the current source would produce (no drift).
const { files, copies } = buildArtifacts(model);
for (const [rel, expected] of Object.entries(files)) {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) { errors.push(`generated file missing: ${rel} (run npm run build)`); continue; }
  if (readFileSync(abs, "utf8") !== expected) errors.push(`generated file out of date: ${rel} (run npm run build)`);
}

// 5. Every packaged closure file exists, matches its canonical source content
//    (with the bundling plugin's tool pins applied — a byte copy when they
//    match the canonical pins), and preserves executable permission.
for (const { source, dest, pins } of copies) {
  const src = join(ROOT, source);
  const dst = join(ROOT, dest);
  if (!existsSync(dst)) {
    errors.push(`generated packaged file missing: ${dest} (run npm run build)`);
    continue;
  }
  let upToDate;
  if (PIN_SCAN_EXTS.test(source)) {
    const expected = applyPins(readFileSync(src, "utf8"), pins || {});
    const leak = expected.match(UNPINNED_RE);
    if (leak)
      errors.push(`${dest}: "${leak[0]}" left unpinned — declare the tool in a plugin's "tools" map`);
    upToDate = readFileSync(dst, "utf8") === expected;
  } else {
    upToDate = readFileSync(src).equals(readFileSync(dst));
  }
  if (!upToDate) {
    errors.push(`generated packaged file out of date: ${dest} (run npm run build)`);
  }
  if ((statSync(src).mode & 0o111) !== (statSync(dst).mode & 0o111)) {
    errors.push(`generated packaged file mode differs: ${dest} (run npm run build)`);
  }
}

// 6. skills/ and plugins/ hold only generated files, and no other SKILL.md
//    exists outside src/skills/. `npx skills add <repo>` installs the first
//    copy of each skill name it finds — skills/ first, then .agents/skills/,
//    .claude/skills/ and dozens of other agent dirs — so a hand-added or
//    leftover SKILL.md (a template recreated under skills/, or the
//    .agents/skills/ that running the CLI inside this repo leaves behind)
//    would shadow the pinned copy.
{
  const generated = new Set([...Object.keys(files), ...copies.map((c) => c.dest)]);
  const SKIP = new Set([".git", "node_modules", "site", ".venv", ".cache", ".pytest_cache"]);
  const walk = (rel) => {
    for (const entry of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(child);
      } else if (/^(skills|plugins)\//.test(child)) {
        if (!generated.has(child))
          errors.push(`${child}: not produced by the build — author under src/, then run npm run build`);
      } else if (entry.name === "SKILL.md" && !child.startsWith("src/skills/")) {
        errors.push(`${child}: a SKILL.md outside src/skills/ shadows the pinned copy for \`npx skills\``);
      }
    }
  };
  walk("");
}

if (errors.length) {
  console.error(`✗ ${errors.length} problem(s):\n` + errors.map((e) => `  - ${e}`).join("\n"));
  process.exit(1);
}
console.log(
  `✓ ${Object.keys(skills).length} skills, ${config.plugins.length} plugins, ` +
  `${copies.length} packaged files — frontmatter valid and generated files in sync.`,
);
