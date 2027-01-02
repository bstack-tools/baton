import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import type { Doc, Result, Severity } from "./types.ts";
import { expandHome, openRepo, repoRoot, type Repo } from "./git.ts";
import { fetchGitHub } from "./github.ts";
import { extractClaims, readBlocks } from "./parse.ts";
import { docKind } from "./discover.ts";
import type { Check, Context } from "./checks/context.ts";
import * as files from "./checks/files.ts";
import * as github from "./checks/github.ts";
import * as prose from "./checks/prose.ts";
import * as repo from "./checks/repo.ts";

/** Checks that still mean something for a file that is in no repo. */
const TEXT_CHECKS: Check[] = [files.links, files.secrets, files.size, files.twins, prose.metrics, prose.headings, prose.checkboxes, files.paths];
const GITHUB_CHECKS: Check[] = [github.refStates, github.replies, github.pullOpened, github.advisories, github.unmentioned];
const REPO_CHECKS: Check[] = [
  repo.commits, repo.latestCommit, repo.branches, repo.branchesKept, repo.currentBranch, repo.notPushed,
  repo.tree, repo.release, repo.freshness,
  files.scripts, files.makeTargets, files.tasks, files.packageManager,
];

export interface Options {
  online?: boolean;
  now?: Date;
}

export async function readDoc(file: string): Promise<Doc> {
  const source = await readFile(file, "utf8");
  const blocks = readBlocks(source);
  return { file, kind: docKind(file) ?? "handoff", source, blocks, claims: extractClaims(blocks) };
}

/** Absolute folders a file mentions that exist here. */
function foldersIn(doc: Doc): string[] {
  const out = new Set<string>();
  for (const c of doc.claims) {
    if (!c.meta.absolute) continue;
    const full = expandHome(c.value);
    if (existsSync(full)) out.add(statSync(full).isDirectory() ? full : dirname(full));
  }
  return [...out];
}

export interface Subject {
  doc: Doc;
  root: string | null;
  folders: string[];
  others: string[];
}

/**
 * Work out which repo a file is about. Usually the one it sits in. A handoff
 * kept in a folder of its own names its repo in the text instead.
 */
export async function subjectOf(file: string): Promise<Subject> {
  const doc = await readDoc(file);
  const folders = foldersIn(doc);
  const roots = new Set<string>();
  for (const f of folders.slice(0, 12)) {
    const root = repoRoot(f);
    if (root) roots.add(root);
  }
  const root = (repoRoot(dirname(file))) ?? [...roots][0] ?? null;
  if (root) roots.delete(root);
  return { doc, root, folders, others: [...roots] };
}

/** Branches a file points to that are gone, with no merge commit to say why. */
async function lostBranches(group: Subject[], main: Repo, open: (root: string) => Repo): Promise<string[]> {
  const out = new Set<string>();
  for (const { doc, others } of group) {
    for (const c of doc.claims) {
      if (c.kind !== "branch" || c.block.past || out.has(c.value) || !repo.pointsTo(c)) continue;
      const found = await Promise.all([main, ...others.map(open)].map((r) => repo.exists(r, c.value)));
      if (!found.includes(true) && !(await main.merges()).has(c.value)) out.add(c.value);
    }
  }
  return [...out].slice(0, 20);
}

const saysNoPull = ({ doc }: Subject) =>
  doc.kind === "handoff" && doc.claims.some((c) => c.kind === "branch" && !c.block.past && github.NO_PULL.test(c.sentence.trimEnd()));

const ORDER: Severity[] = ["stale", "suspect", "note"];

/** docs/handoff.md, in a repo with a skill called handoff, is that skill's manual. */
const isManual = async (doc: Doc, repo: Repo) =>
  basename(doc.file) === "handoff.md" && /[\\/]docs[\\/]/.test(doc.file) && ((await repo.files()).names.get("SKILL.md") ?? []).some((f) => /(?:^|\/)handoff\/SKILL\.md$/.test(f));

/** Check files, sharing git facts and one GitHub request per repo. */
export async function checkFiles(paths: string[], opts: Options = {}): Promise<Result[]> {
  const { online = true, now = new Date() } = opts;
  const subjects = await Promise.all(paths.map(subjectOf));
  const repos = new Map<string, Repo>();
  const open = (root: string) => {
    if (!repos.has(root)) repos.set(root, openRepo(root, online));
    return repos.get(root)!;
  };

  const groups = new Map<string, Subject[]>();
  for (const s of subjects) {
    const key = s.root ?? `none:${s.doc.file}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }

  const results = await Promise.all(
    [...groups.values()].map(async (group) => {
      const main = open(group[0].root ?? dirname(group[0].doc.file));
      const self = group[0].root ? await main.slug() : null;
      const refs = group.flatMap((s) => s.doc.claims.filter((c) => c.kind === "ref" && !c.meta.advisory));
      const wanted = refs
        .map((c) => ({ owner: c.meta.owner ?? self?.owner ?? "", repo: c.meta.repo ?? self?.repo ?? "", number: c.value }))
        .filter((r) => r.owner && r.repo);
      // Only spend a network call when a file has something to ask about.
      const lost = online && self ? await lostBranches(group, main, open) : [];
      const asks = wanted.length > 0 || lost.length > 0 || (self !== null && group.some(saysNoPull));
      const facts = online && asks ? await fetchGitHub(wanted, self, lost, (await main.origin())?.owner) : null;

      return Promise.all(
        group.map(async ({ doc, root, folders, others }): Promise<Result> => {
          const skipped = new Set<string>();
          if (doc.claims.some((c) => c.kind === "ref") && !facts) {
            skipped.add(!online ? "PR and issue states: offline."
              : asks ? "PR and issue states: `gh` did not answer."
              : "PR and issue states: this repo has no remote on GitHub.");
          }
          if (!root) skipped.add("Git checks: this file is not in a repo and names none.");
          const ctx: Context = { doc, repo: main, others: others.map(open), folders, github: facts, now, skipped };
          const manual = await isManual(doc, main);
          if (manual) skipped.add("Everything: this is a page about a handoff skill, not a handoff.");
          const checks = manual ? [] : [...TEXT_CHECKS, ...(root ? REPO_CHECKS : []), ...(facts ? GITHUB_CHECKS : [])];
          const found = (await Promise.all(checks.map((check) => check(ctx)))).flat();
          for (const gap of [main, ...ctx.others].flatMap((r) => [...r.gaps])) skipped.add(gap);
          const ignored = new Set(doc.blocks.filter((b) => b.ignored).map((b) => b.line));
          const checked: Record<string, number> = {};
          if (doc.claims.some((c) => c.block.past)) skipped.add("Older log entries: they record the past, so they are not held to today's repo.");
          for (const c of doc.claims) if (!c.block.past && !manual) checked[c.kind] = (checked[c.kind] ?? 0) + 1;
          return {
            file: doc.file,
            repo: root ?? dirname(doc.file),
            kind: doc.kind,
            findings: found
              .filter((f) => !ignored.has(f.line))
              .sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || a.line - b.line),
            checked,
            skipped: [...skipped],
          };
        }),
      );
    }),
  );
  const byFile = new Map(results.flat().map((r) => [r.file, r]));
  return paths.map((p) => byFile.get(p)!);
}

/**
 * Drop files in folders that git ignores: vendored or generated, not yours to
 * fix. An ignored file at the top of a repo stays, since keeping HANDOFF.md
 * out of git is a normal choice.
 */
export async function dropIgnored(paths: string[]): Promise<string[]> {
  const byRoot = new Map<string, string[]>();
  for (const p of paths) {
    const root = repoRoot(dirname(p));
    if (root && dirname(p) !== root) byRoot.set(root, [...(byRoot.get(root) ?? []), p]);
  }
  const ignored = new Set<string>();
  await Promise.all(
    [...byRoot].map(async ([root, files]) => {
      const out = await openRepo(root).git(["check-ignore", "--stdin", "-z"], files.join("\0"));
      for (const f of (out ?? "").split("\0")) if (f) ignored.add(f);
    }),
  );
  return paths.filter((p) => !ignored.has(p));
}

/** Drop copies of one file, such as the same AGENTS.md in twenty worktrees. */
export async function dropCopies(paths: string[]): Promise<{ kept: string[]; copies: number }> {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const p of paths) {
    const hash = createHash("sha256").update(await readFile(p)).digest("hex");
    if (seen.has(hash)) continue;
    seen.add(hash);
    kept.push(p);
  }
  return { kept, copies: paths.length - kept.length };
}
