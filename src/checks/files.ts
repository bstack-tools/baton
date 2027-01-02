import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join, normalize, relative } from "node:path";
import type { Claim, Finding } from "../types.ts";
import { expandHome, type Removal } from "../git.ts";
import { anchorsIn, sameName } from "../headings.ts";
import { FUTURE, GONE, plural, withoutCode } from "../text.ts";
import { allProse, claimsOf, finding, knewOf, saysGone, type Check, type Context } from "./context.ts";

const NEGATED = /\b(?:no|not|never|without|isn'?t|aren'?t|missing|absent)\b[^.;`]{0,20}`?$/i;

/** "A `make bench` target would help" asks for one. */
const WOULD = /\b(?:would|could|might)\b/i;
/** The sentence tells how things were. */
const PAST = /\b(?:began|originally|initially|previously|started (?:out )?as|historical(?:ly)?|(?:is|are) generated)\b/i;
/** Kept out of git on purpose, so it is not in every copy of the repo. */
const NOT_IN_GIT = /\b(?:git-?ignored|not (?:be )?(?:committed|tracked|checked in)|untracked|local[- ]only|not add to git)\b/i;

/** "Put types in a dedicated `types.ts` or `types.d.ts`" is a rule for new files, which can make it again. */
const PUT_IN = /\b(?:put|place|save|store|add|create|keep)\b[^.;`]{0,60}\b(?:in|into|under)\s+(?:[\w-]+\s+){0,3}(?:`[^`]+`,?\s+(?:(?:or|and)\s+)?)*`?$/i;
/** "`AGENTS.md` / `CLAUDE.md`", or all three in one paragraph, is about files of that kind in any repo. */
const ofAKind = (c: Claim) => /^(?:AGENTS|CLAUDE|GEMINI)\.md$/.test(c.value)
  && (/\.md`?\s*\/\s*`?$/.test(c.before) || /^`?\s*\/\s*`?[\w.]+\.md\b/.test(c.after) || new Set(c.block.text.match(/\b(?:AGENTS|CLAUDE|GEMINI)\.md\b/g)).size === 3);

/** "github.com/rs/zerolog" is a package, even if a copy was once in vendor/. */
const WEB_NAME = /^(?:[\w-]+\.)+(?:com|org|net|io|dev|in)\//i;
/** The file has a command that makes this path, such as "curl -o lib/a.c". */
const makes = (ctx: Context, path: string) =>
  ctx.doc.blocks.some((b) => b.type === "code" && new RegExp(`(?:\\s-o|--output|>|\\btee|\\btouch|\\bmkdir(?: -p)?)[\\s=]+["']?(?:\\./)?${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/?(?=["'\\s]|$)`).test(b.text));

/**
 * A path the file points at should be there.
 *
 * "I could not find it" is weak evidence: it may be a file still to be written,
 * or one in another repo. So a missing path is only reported when git history
 * shows it was deleted, or the file itself says so elsewhere.
 */
export const paths: Check = async (ctx) => {
  const out: Finding[] = [];
  const seen = new Set<string>();
  const together = new Map<string, { claim: Claim; date: string }[]>();
  for (const c of claimsOf(ctx, "path")) {
    if (seen.has(c.value) || (await present(ctx, c))) continue;
    // "A new transform, `x.py`" is still to be written, even if there once was one.
    if (/\bnew\b[^.;`]{0,24}`?$/i.test(c.before)) continue;
    if (saysGone(c) || NEGATED.test(c.before) || PAST.test(c.sentence) || /^`?\s+(?:was|were|had|held|used)\b/.test(c.after)) continue;
    // "Default `./runs`" is a folder the program makes when it runs.
    if (/\bdefaults?\b[^.;`]{0,20}`?$/i.test(c.before)) continue;
    if (PUT_IN.test(c.before) || ofAKind(c) || WEB_NAME.test(c.value) || makes(ctx, c.value)) continue;
    // "[`src/a/`](https://…/tree/windows/src/a)" says where it is.
    if (/^`?\]\(https?:/.test(c.after)) continue;

    if (c.meta.absolute) {
      const full = expandHome(c.value);
      // Instruction files describe other people's machines too.
      if (ctx.doc.kind !== "handoff") continue;
      // Only judge places we know: a folder that is there, minus the entry.
      if (/\s-/.test(c.value) || /[*<{…]|\.\.\./.test(c.value) || FUTURE.test(c.sentence)) continue;
      if (full.startsWith(expandHome("~/")) && existsSync(dirname(full)) && dirname(full) !== expandHome("~") && (await ownFile(ctx))) {
        seen.add(c.value);
        out.push(finding("suspect", "path.missing", c, `${c.value} does not exist on this machine.`));
      }
      continue;
    }

    const removed = NOT_IN_GIT.test(withoutCode(c.block.text)) ? null : await findRemoved(ctx, c);
    if (removed) {
      if (await knewOf(ctx, c.line, removed.sha)) continue;
      seen.add(c.value);
      const moved = await movedTo(ctx, removed);
      if (!moved) together.set(removed.sha, [...(together.get(removed.sha) ?? []), { claim: c, date: removed.date }]);
      else out.push(finding("stale", "path.missing", c, `${c.value} was removed in ${removed.sha} (${removed.date}). A file with that name is now at ${moved}.`));
      continue;
    }

    const contradiction = saysDeleted(ctx, c);
    if (contradiction) {
      seen.add(c.value);
      out.push(finding("stale", "path.missing", c, `${c.value} does not exist, and line ${contradiction} says it was deleted.`));
    }
  }
  // One commit that deletes a folder can break twenty lines. That is one problem.
  for (const [sha, gone] of together) {
    const [first] = gone;
    if (gone.length < 4) {
      for (const { claim, date } of gone) out.push(finding("stale", "path.missing", claim, `${claim.value} was removed in ${sha} (${date}).`));
      continue;
    }
    out.push(finding("stale", "path.missing", first.claim, `${gone.length} paths named here were removed in ${sha} (${first.date}): ${several(gone.map(({ claim }) => ({ claim, name: claim.value })))}.`));
  }
  return out;
};

/** The first three, and the lines of the rest. */
function several(all: { claim: Claim; name: string }[]): string {
  const some = all.slice(0, 3).map(({ claim, name }) => `${name} (line ${claim.line})`).join(", ");
  const lines = [...new Set(all.slice(3).map(({ claim }) => claim.line))];
  return `${some}, and ${all.length - 3} more on ${lines.length === 1 ? "line" : "lines"} ${lines.join(", ")}`;
}

/** Whether this user last wrote the file, so that `~` in it means their home. */
async function ownFile(ctx: Context): Promise<boolean> {
  const self = relative(ctx.repo.root, ctx.doc.file);
  const author = self.startsWith("..") ? "" : await ctx.repo.text(["log", "-1", "--format=%ae", "--", self]);
  if (!author || (await ctx.repo.dirty()).some((d) => d.path === self)) return true;
  return author.toLowerCase() === (await ctx.repo.text(["config", "user.email"])).toLowerCase();
}

/** A path as it would be if it started from the file's own folder. */
function nearDoc(ctx: Context, path: string): string {
  const at = relative(ctx.repo.root, dirname(ctx.doc.file));
  return at.startsWith("..") ? path : join(at, path);
}

async function present(ctx: Context, c: Claim): Promise<boolean> {
  if (c.meta.absolute) return existsSync(expandHome(c.value));
  const bases = [ctx.repo.root, dirname(ctx.doc.file), ...ctx.folders, ...ctx.others.map((r) => r.root)];
  const rels = c.meta.base ? [join(c.meta.base, c.value), c.value] : [c.value];
  for (const base of bases) for (const rel of rels) if (existsSync(join(base, rel))) return true;
  // Files are often named from inside their package: `quack/schemas.py`.
  const { suffixes, names } = await ctx.repo.files();
  if (!c.value.includes("/") && names.has(c.value)) return true;
  if (suffixes.some((s) => s.endsWith(`/${c.value}`))) return true;
  // Ignored output (dist/, .env) comes and goes; its absence means nothing.
  // The slash matters: the pattern `dist/` does not match a missing "dist".
  const near = nearDoc(ctx, c.value);
  if ((await ctx.repo.git(["check-ignore", "--", c.value, `${c.value}/`, near, `${near}/`])) !== null) return true;
  return (await ctx.repo.inAbsentSubmodule(c.value)) || ctx.repo.inAbsentSubmodule(near);
}

async function findRemoved(ctx: Context, c: Claim): Promise<(Removal & { path: string }) | null> {
  const removed = await ctx.repo.removed();
  const rel = normalize(join(c.meta.base ?? "", c.value));
  for (const p of [rel, c.value, nearDoc(ctx, c.value)]) {
    const hit = removed.get(p);
    if (hit) return { ...hit, path: p };
  }
  // A bare name like `utils.ts` matches too much to trust deeper in the tree.
  if (!c.value.includes("/")) return null;
  for (const [p, hit] of removed) if (p.endsWith(`/${c.value}`)) return { ...hit, path: p };
  return null;
}

/** Where the commit that removed a file put it. A shared name alone proves nothing: types.ts is everywhere. */
async function movedTo(ctx: Context, { path, sha }: Removal & { path: string }): Promise<string | null> {
  const same = (await ctx.repo.files()).names.get(basename(path)) ?? [];
  return same.length === 1 && (await ctx.repo.addedIn(sha)).includes(same[0]) ? same[0] : null;
}

/** Another line of the same file that says this exact file was deleted. */
function saysDeleted(ctx: Context, c: Claim): number | null {
  const name = basename(c.value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // A hidden state file comes and goes as its program runs.
  if (!/\.\w+$/.test(c.value) || name.startsWith("\\.")) return null;
  const said = new RegExp(`(?<![\\w/-])\`?${name}\`? (?:was |is |has been )?(?:now )?(?:deleted|removed)\\b`, "i");
  return allProse(ctx).find((b) => b !== c.block && said.test(b.text))?.line ?? null;
}

/** `../../issues/12` is how GitHub files link to the pages of their own repo. */
const GITHUB_PAGE = /^(?:\.\.\/)+(?:issues|pulls?|releases|wiki|actions|discussions|security|projects|compare|commits?|blob|tree|labels|milestones?)(?:\/|$)/;

/** "[x](docs/x.md)" stands for any file. */
const STAND_IN = /(?:^|\/)(?:x{1,3}|xyz|foo|bar|baz)(?:\.\w+)?$/i;
/** The sentence allows for the file not being here. */
const MAY_BE_ABSENT = /\b(?:if (?:it |they )?(?:exists?|(?:is |are )?(?:present|available))|(?:when|where) (?:present|available)|(?:enterprise|private|internal) (?:repo(?:sitory)?|edition|fork))\b/i;

/** "#L12" is a line, and "#top" is the top of any page. */
const NOT_A_HEADING = /^(?:L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?|top|:~:.*)?$/i;

/** The heading a link names, when the file it opens has none like it. */
async function missingHeading(file: string, link: string): Promise<string | null> {
  let name = /#(.*)$/.exec(link)?.[1] ?? "";
  try {
    name = decodeURIComponent(name);
  } catch {
    // Keep the raw text when it is not valid encoding.
  }
  if (!/\.md$/i.test(file) || NOT_A_HEADING.test(name) || /[<>{}*]|\.\.\.|…/.test(name)) return null;
  const names = anchorsIn(await readFile(file, "utf8").catch(() => "<h1>"));
  return !names || names.has(sameName(name).replace(/^user-content-/, "")) ? null : name;
}

/** A markdown link or @import that goes nowhere. */
export const links: Check = async (ctx) => {
  const out: Finding[] = [];
  const broken: { claim: Claim; name: string }[] = [];
  const headless: { claim: Claim; name: string }[] = [];
  for (const c of claimsOf(ctx, "link")) {
    // Only instruction files have imports. A bare "@name" is a person.
    if (c.meta.import && (ctx.doc.kind !== "instructions" || !/[./]/.test(c.value))) continue;
    let target = c.value.replace(/[#?].*$/, "").replace(/:\d+(?:[-:]\d+)*$/, "");
    try {
      target = decodeURIComponent(target);
    } catch {
      // Keep the raw text when it is not valid encoding.
    }
    if (!target || /[<>{}*]|\.\.\.|…/.test(target) || GITHUB_PAGE.test(target) || STAND_IN.test(target) || MAY_BE_ABSENT.test(c.sentence)) continue;
    // "[text](url)" and "[link](./target.html)" show how to write one.
    if (/^(?:url|link|path|file|href|target|address|source)$/i.test(target) || /^\[(?:text|link|label|link text|title)\]/i.test(c.raw)) continue;
    const full = target.startsWith("~") ? expandHome(target) : join(dirname(ctx.doc.file), target);
    const there = [full, join(ctx.repo.root, target)].find((f) => existsSync(f));
    if (there) {
      const name = c.meta.import ? null : await missingHeading(there, c.value);
      if (name) headless.push({ claim: c, name: `${target}#${name}` });
      continue;
    }
    // A link out of the repo is for a layout this copy may not have, such as a submodule's.
    const inRepo = relative(ctx.repo.root, full);
    if (inRepo.startsWith("..") || (await ctx.repo.inAbsentSubmodule(inRepo)) || (await ctx.repo.inAbsentSubmodule(target))) continue;
    // "@CLAUDE.local.md" is each person's own, and so is anything git ignores.
    if (/\.local\.\w+$/.test(target) || (await ctx.repo.git(["check-ignore", "--", inRepo])) !== null) continue;
    if (c.meta.import) out.push(finding("stale", "import.missing", c, `This imports ${target}, which does not exist, so nothing is loaded.`));
    else broken.push({ claim: c, name: target });
  }
  if (broken.length < 4) for (const { claim, name } of broken) out.push(finding("stale", "link.broken", claim, `This links to ${name}, which does not exist.`));
  else out.push(finding("stale", "link.broken", broken[0].claim, `${broken.length} links here go to files that do not exist: ${several(broken)}.`));
  if (headless.length < 4) for (const { claim, name } of headless) out.push(finding("suspect", "link.heading", claim, `This links to ${name}, but that file has no heading with that name.`));
  else out.push(finding("suspect", "link.heading", headless[0].claim, `${headless.length} links here go to headings that do not exist: ${several(headless)}.`));
  return out;
};

/**
 * Whether the file tells you to run this. A command that prose only mentions may
 * belong to another repo, or be what the sentence says does not exist.
 */
const toRun = (c: Claim) => c.block.type === "code" || /(?:^|[^\w])(?:run|use|call|execute|try|type|start(?: with)?|then|and|do)\s*:?\s*`?$/i.test(c.before) && !WOULD.test(c.sentence);
/** "`make tiles` in **shop-tools**" is run somewhere else. */
const ELSEWHERE = /^`?,?\s+(?:in|from|inside)\s+(?:the\s+)?(?:\*\*|`)?[\w.-]+[-/][\w.-]+/i;

/** "Work in a checkout of `acme/engine`" sends you, and the commands after it, to another repo. */
const inCheckout = (c: Claim) => c.block.type !== "code" && /\b(?:checkout|clone|fork) of\s+`?[\w.-]+\/[\w.-]+/i.test(c.block.text.slice(0, c.at));

/** A command the file tells you to run should work. */
export const scripts: Check = async (ctx) => {
  const wanted = claimsOf(ctx, "script");
  const packages = wanted.length ? await ctx.repo.packages() : [];
  const out: Finding[] = [];
  const seen = new Set<string>();
  // An explicit run is stronger evidence than shorthand for the same name.
  for (const c of wanted.toSorted((a, b) => Number(!!a.meta.shorthand) - Number(!!b.meta.shorthand))) {
    if (seen.has(c.value) || !packages.length) continue;
    const at = c.meta.base ? packages.filter((p) => p.dir === normalize(c.meta.base)) : packages;
    if ((at.length ? at : packages).some((p) => p.scripts[c.value])) continue;
    if (c.meta.shorthand && ["", ...packages.map((p) => p.dir)].some(
      (dir) => existsSync(join(ctx.repo.root, dir, "node_modules", ".bin", c.value)),
    )) continue;
    // `npm start` falls back to server.js, and a proposed script is not a claim.
    if (c.value === "start" || !toRun(c) || ELSEWHERE.test(c.after) || GONE.test(c.sentence) || FUTURE.test(withoutCode(c.before)) || NEGATED.test(c.before)) continue;
    if (/\b(?:add|script named|an? npm script)\b/i.test(c.before) || inCheckout(c)) continue;
    // The file shows the line to add to package.json first.
    if (ctx.doc.source.includes(`"${c.value}":`)) continue;
    seen.add(c.value);
    const close = nearest(c.value, packages.flatMap((p) => Object.keys(p.scripts)));
    // The script may belong to a repo that this handoff sits outside of.
    const inside = c.block.type === "code" || dirname(ctx.doc.file).startsWith(ctx.repo.root);
    const message = c.meta.shorthand
      ? `No package.json here has a "${c.value}" script. Check that \`${c.raw}\` is available.`
      : `No package.json here has a "${c.value}" script, so \`${c.raw}\` fails.`;
    out.push(finding(inside && !c.meta.shorthand ? "stale" : "suspect", "script.missing", c, message + (close ? ` Did it become "${close}"?` : "")));
  }
  return out;
};

function nearest(name: string, all: string[]): string | null {
  const parts = new Set(name.split(/[:\-_]/));
  return all.find((s) => s !== name && s.split(/[:\-_]/).some((p) => p.length > 3 && parts.has(p))) ?? null;
}

/** `make x` needs a target called x. */
export const makeTargets: Check = async (ctx) => {
  const wanted = claimsOf(ctx, "make");
  if (!wanted.length) return [];
  const { readFile } = await import("node:fs/promises");
  const { names } = await ctx.repo.files();
  const files = names.get("Makefile") ?? [];
  // CMake and autotools write another Makefile, with targets of its own.
  if (!files.length || ["CMakeLists.txt", "configure.ac", "Makefile.in"].some((f) => names.has(f))) return [];
  const text = (await Promise.all(files.map((f) => readFile(join(ctx.repo.root, f), "utf8").catch(() => "")))).join("\n");
  // Included files and pattern rules can define targets we cannot see.
  if (/^-?include\b|^[^\s:]*%[^\s:]*:/m.test(text)) return [];
  const targets = new Set([...text.matchAll(/^([\w./ -]+?)\s*:(?!=)/gm)].flatMap((m) => m[1].split(/\s+/)));
  return wanted
    .filter((c) => !targets.has(c.value) && toRun(c) && !inCheckout(c) && !ELSEWHERE.test(c.after) && !NEGATED.test(c.before) && !GONE.test(c.sentence) && !FUTURE.test(withoutCode(c.before)))
    .map((c) => finding("stale", "make.missing", c, `The Makefile has no "${c.value}" target, so \`${c.raw}\` fails.`));
};

/** `deno task x` needs a task in deno.json or a package.json script. */
export const tasks: Check = async (ctx) => {
  const wanted = claimsOf(ctx, "task");
  if (!wanted.length) return [];

  const { readFile } = await import("node:fs/promises");
  const { names } = await ctx.repo.files();

// deno.jsonc is intentionally not parsed.
if ((names.get("deno.jsonc") ?? []).length) return [];

const denoFiles = names.get("deno.json") ?? [];
if (!denoFiles.length) return [];
  const denoTasks = new Set<string>();

  for (const file of denoFiles) {
    const text = await readFile(join(ctx.repo.root, file), "utf8").catch(() => "");
    try {
      const config = JSON.parse(text);
      Object.keys(config.tasks ?? {}).forEach((task) => denoTasks.add(task));
    } catch {
      return [];
    }
  }

  const packages = await ctx.repo.packages();
  const packageScripts = new Set(packages.flatMap((p) => Object.keys(p.scripts)));

  return wanted
    .filter((c) =>
      !denoTasks.has(c.value) &&
      !packageScripts.has(c.value) &&
      toRun(c) &&
      !inCheckout(c) &&
      !ELSEWHERE.test(c.after) &&
      !NEGATED.test(c.before) &&
      !GONE.test(c.sentence) &&
      !FUTURE.test(withoutCode(c.before))
    )
    .map((c) =>
      finding("stale", "task.missing", c, `No deno.json, deno.jsonc, or package.json defines the "${c.value}" task, so \`${c.raw}\` fails.`)
    );
};

/** Instructions that use one package manager in a repo locked to another. */
export const packageManager: Check = async (ctx) => {
  const locks: Record<string, string> = { "package-lock.json": "npm", "pnpm-lock.yaml": "pnpm", "yarn.lock": "yarn", "bun.lock": "bun", "bun.lockb": "bun" };
  const { names } = await ctx.repo.files();
  const used = new Set(Object.keys(locks).filter((l) => names.has(l)).map((l) => locks[l]));
  if (used.size !== 1) return [];
  const [real] = used;
  const wrong = claimsOf(ctx, "script").find((c) => c.meta.pm !== real && !NEGATED.test(c.before) && !/\bnot\b/i.test(c.sentence));
  // Bun and pnpm users do run package scripts with `npm run`, and it works.
  if (!wrong || wrong.meta.pm === "npm") return [];
  return [finding("suspect", "manager.mismatch", wrong, `This uses ${wrong.meta.pm}, but the only lockfile here is for ${real}.`)];
};

const SECRETS: [string, RegExp][] = [
  ["an AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["a GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b/],
  ["an Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{30,}/],
  ["an API key", /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}/],
  ["a Slack token", /\bxox[abprs]-[A-Za-z0-9-]{20,}/],
  ["a Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["a Hugging Face token", /\bhf_[A-Za-z0-9]{30,}\b/],
  ["a Telegram bot token", /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/],
  // The marker quoted in a sentence is not a key: one starts a line or has text after it.
  ["a private key", /^\s*-----BEGIN [A-Z ]*PRIVATE KEY-----\s*$|-----BEGIN [A-Z ]*PRIVATE KEY-----\\n/],
  // A host with no dot, such as "db", is a container on this machine.
  ["a database password", /\bpostgres(?:ql)?:\/\/[^:\s/]+:(?!pass|\*|<|\$|\.|xxx|secret)[^@\s]{8,}@(?!127\.)[\w-]+\./i],
];
/** Documentation's own examples, and "xxxxxxxx". */
const FAKE = /EXAMPLE|(.)\1{7}/;

/** A live credential in a file that agents read and people commit. */
export const secrets: Check = (ctx) => {
  const out: Finding[] = [];
  ctx.doc.source.split("\n").forEach((text, i) => {
    // The value itself is never printed: reports get pasted into chats.
    const hit = SECRETS.find(([, re]) => {
      const m = re.exec(text);
      return m && (m[0].includes("-----") || !FAKE.test(m[0]));
    });
    if (hit) out.push(finding("stale", "secret.exposed", { line: i + 1 }, `This line contains what looks like ${hit[0]}. Remove it and replace the credential.`));
  });
  return out;
};

/** Instruction files load into every session, so size is a running cost. */
export const size: Check = (ctx) => {
  const chars = ctx.doc.source.length;
  if (ctx.doc.kind !== "instructions" || chars <= 40_000) return [];
  return [finding("note", "instructions.large", { line: 1 }, `This file is ${Math.round(chars / 1000)}k characters, about ${Math.round(chars / 4000)}k tokens, and loads into every session. Move detail into linked files.`)];
};

/** AGENTS.md and CLAUDE.md kept as copies, where one has fallen behind. */
export const twins: Check = async (ctx) => {
  if (basename(ctx.doc.file) !== "CLAUDE.md") return [];
  const { readFile } = await import("node:fs/promises");
  const other = await readFile(join(dirname(ctx.doc.file), "AGENTS.md"), "utf8").catch(() => null);
  if (!other) return [];
  const lines = (s: string) => new Set(s.split("\n").map((l) => l.trim()).filter((l) => l.length > 20));
  const [a, b] = [lines(ctx.doc.source), lines(other)];
  const shared = [...a].filter((l) => b.has(l)).length;
  const differ = a.size - shared + (b.size - shared);
  // A line or two of difference is usually a deliberate per-tool header.
  if (shared < 15 || shared / Math.max(a.size, b.size) < 0.6 || differ < 5) return [];
  return [finding("suspect", "twins.differ", { line: 1 }, `CLAUDE.md and AGENTS.md share ${plural(shared, "line")} but differ on ${differ}, so different agents get different rules. Keep one and import it from the other with @AGENTS.md.`)];
};
