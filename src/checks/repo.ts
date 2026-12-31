import { stat } from "node:fs/promises";
import { basename, relative } from "node:path";
import type { Claim, Finding } from "../types.ts";
import type { Repo } from "../git.ts";
import { FUTURE, formatDate, lineOf, parseDate, plural } from "../text.ts";
import { allProse, claimsOf, finding, knewOf, prose, saysGone, type Check, type Context } from "./context.ts";

/** Words right before a hex string that say it is a commit, or is not. */
const COMMIT_WORD = /\b(?:commits?|head|tip|merged|landed|reverted|fixed|introduced|cherry-pick\w*|merge)\b[^.;]{0,40}$/i;
const NOT_COMMIT = /\b(?:sandbox|sha-?256|hash\w*|checksum|digest|container|deployment|session|project|key|token|id|uuid)\b[^.;]{0,30}$/i;

const known = async (ctx: Context, shas: string[]): Promise<Map<string, Repo> | null> => {
  const out = new Map<string, Repo>();
  for (const repo of [ctx.repo, ...ctx.others]) {
    const left = shas.filter((s) => !out.has(s));
    if (!left.length) break;
    const found = await repo.commits(left);
    if (!found) return null;
    for (const s of found) out.set(s, repo);
  }
  return out;
};

/** A named commit should exist, and one described as merged should have landed. */
export const commits: Check = async (ctx) => {
  const claims = claimsOf(ctx, "commit").filter((c) => !NOT_COMMIT.test(c.before));
  if (!claims.length) return [];
  const where = await known(ctx, [...new Set(claims.map((c) => c.value))]);
  if (!where) return [];

  const out: Finding[] = [];
  for (const c of claims) {
    const repo = where.get(c.value);
    if (!repo) {
      if (!COMMIT_WORD.test(c.before) || saysGone(c)) continue;
      // Handoffs often name commits of a submodule or an upstream project, so
      // not finding one proves little.
      out.push(finding("note", "commit.missing", c, `Commit ${c.value} is not in this repo. It belongs to another repo, was never pushed, or was rebased away.`));
      continue;
    }
    if (repo !== ctx.repo) continue;
    // Only "abc1234 merged" or "merged as abc1234", not any sha near the word.
    const saysMerged = /\b(?:merged|landed)\b[^.;,]{0,25}$/i.test(c.before) || /^`?\)?\s*(?:is |was )?(?:merged|landed)\b/i.test(c.after);
    if (!saysMerged || FUTURE.test(c.sentence) || /\b(?:not|un)\s?merged\b/i.test(c.sentence)) continue;
    const main = await repo.mainline();
    if ((await repo.isAncestor(c.value, main)) || (await repo.isAncestor(c.value, "HEAD"))) continue;
    out.push(finding("suspect", "commit.unmerged", c, `Commit ${c.value} is described as merged, but it is not on ${main}. A squash merge would also look like this.`));
  }
  return out;
};

/** "The latest commit is abc1234", when more have landed on top. */
export const latestCommit: Check = async (ctx) => {
  const out: Finding[] = [];
  for (const c of claimsOf(ctx, "commit")) {
    // "Production head abc1234" is a server's, so only git's own HEAD counts.
    if (!/(?:\bHEAD|\b(?:[Ll]atest|[Cc]urrent|[Nn]ewest|[Ll]ast) commit)\W*(?:is|at)?\s*(?:at\s*)?`?$/.test(c.before)) continue;
    // "PR #9: tests pass on HEAD abc1234" is about that PR. "Measured at HEAD
    // abc1234" and "HEAD abc1234 (14 Jun 2026)" say when, and stay true.
    if (/#\d/.test(c.before) || /\b(?:measured|tested|verified|as of|ran|run|built)\b/i.test(c.before) || parseDate(c.after.slice(0, 24))) continue;
    // A sentence naming another checkout is about that checkout.
    if (/(?:~|\/Users|\/home)\//.test(`${c.before} ${c.after}`.replace(ctx.repo.root, ""))) continue;
    if (!(await ctx.repo.commits([c.value]))?.has(c.value)) continue;
    const tips = await ctx.repo.list(["for-each-ref", "--format=%(objectname)", "refs/heads", "refs/remotes"]);
    const head = await ctx.repo.head();
    if ([head, ...tips].some((t) => t.startsWith(c.value))) continue;
    const count = async (...paths: string[]) => +(await ctx.repo.text(["rev-list", "--count", `${c.value}..HEAD`, ...paths])) || 0;
    // Committing the handoff itself always adds one, so notes alone do not count.
    const ahead = (await count("--", ":/", ":(top,exclude,glob)**/*.md")) && (await count());
    if (ahead) out.push(finding("stale", "commit.latest", c, `${c.value} is no longer the latest commit. ${plural(ahead, "commit")} came after it, and HEAD is ${head.slice(0, 7)}.`));
  }
  return out;
};

export const exists = async (repo: Repo, name: string) => (await repo.localBranches()).has(name) || (await repo.remoteBranches()).has(name);

/** An item already ticked off. */
const DONE = /[✅☑✔]|^\W*\[[xX]\]|~~/u;
/** Words that send you to a branch now, or a "Branch: x" line. */
const HERE = /\b(?:current(?:ly)?|active|now|next|continue|resume|pick up|check ?out|switch|work(?:ing on| (?:is|happens|continues) (?:on|in))|lives? (?:on|in)|push(?:es)? to|rebase|stay on)\b|^\W*(?:work on|(?:\w+ )?branch\W*:)/i;

/** Whether a branch is named as a place to go, and not as history or an example. */
export function pointsTo(c: Claim): boolean {
  if (saysGone(c) || DONE.test(c.block.text.slice(0, 60))) return false;
  // "## Parser (`feat/parser`; merged in 1a2b3c4)" is one label, whatever its punctuation.
  if (c.block.type === "heading" && /\b(?:merged|landed|done|shipped|complete[d]?)\b/i.test(c.block.text)) return false;
  // "Merged feat/x" is history, not a direction.
  if (/\b(?:merged|landed|squashed)\b/i.test(c.sentence) && !/\bstill\b/i.test(c.sentence)) return false;
  if (/\bopened (?:an? )?(?:draft )?(?:pr|pull request)\b/i.test(c.sentence)) return false;
  return !/\bnew branch\b|\bcreate\w*\b|\be\.g\.|\bfor example\b|\bsuch as\b/i.test(c.sentence);
}

/** A branch the file sends you to should still be there. */
export const branches: Check = async (ctx) => {
  const out: Finding[] = [];
  const missing: Claim[] = [];
  const seen = new Set<string>();
  for (const c of claimsOf(ctx, "branch")) {
    if (seen.has(c.value) || !pointsTo(c)) continue;
    let found = false;
    for (const repo of [ctx.repo, ...ctx.others]) found ||= await exists(repo, c.value);
    if (found) continue;
    seen.add(c.value);
    if (!(await ctx.repo.seesAllBranches())) continue;
    const merge = (await ctx.repo.merges()).get(c.value);
    // A squash merge leaves no trace in git, but the PR remembers its branch.
    const pull = ctx.github?.pullFrom.get(c.value);
    const gone = (message: string) => {
      missing.push(c);
      out.push(finding("stale", "branch.missing", c, message));
    };
    if (merge && !HERE.test(c.sentence) && (await knewOf(ctx, c.line, merge))) continue;
    if (merge) gone(`Branch ${c.value} is gone. It was merged in ${merge} and deleted.`);
    else if (pull && pull.state !== "open") gone(`Branch ${c.value} is gone. PR #${pull.number}, which came from it, was ${pull.state}${pull.state === "closed" ? " without merging" : ""}.`);
    // With no trace of it here, it may belong to a repo we cannot see.
    // An instruction file names branches as a convention, so stay quiet there.
    else if (ctx.doc.kind === "handoff" && /\bbranch\b/i.test(c.before)) out.push(finding("note", "branch.missing", c, `Branch ${c.value} does not exist locally or on the remote, and no merge of it is recorded here.`));
  }
  // A branch in a heading or in brackets is a label. A file that names many finished
  // ones is a record of past work. Only a clear "work is here" is wrong then.
  const record = missing.length >= 3;
  for (const c of missing) {
    const f = out.find((x) => x.line === c.line && x.message.startsWith(`Branch ${c.value} is gone`));
    const label = c.block.type === "heading" || c.before.lastIndexOf("(") > c.before.lastIndexOf(")");
    if (f && (record || label) && !HERE.test(c.sentence)) f.severity = "note";
  }
  return out;
};

/** "Branches kept", in a repo where only main is left. */
export const branchesKept: Check = async (ctx) => {
  const out: Finding[] = [];
  for (const b of prose(ctx)) {
    const m = /\bbranches\s+(?:were\s+|are\s+)?(?:all\s+)?(?:kept|retained|still (?:there|exist))\b|\bkept (?:the|all|both) branches\b/i.exec(b.text);
    if (!m) continue;
    const main = await ctx.repo.mainName();
    const left = new Set([...(await ctx.repo.localBranches()), ...(await ctx.repo.remoteBranches())]);
    left.delete(main);
    if (left.size || !(await ctx.repo.seesAllBranches())) continue;
    const other = allProse(ctx).find((x) => x !== b && /\bbranches\b[^.;]{0,20}\bdeleted\b|\bdeleted\b[^.;]{0,30}\bbranches\b/i.test(x.text));
    const also = other ? ` Line ${other.line} already says they were deleted.` : "";
    out.push(finding("stale", "branch.kept", { line: lineOf(b, m.index) }, `This says the branches were kept, but only ${main} exists.${also}`));
  }
  return out;
};

/** "Currently on branch X", when another branch is checked out. */
export const currentBranch: Check = async (ctx) => {
  // In AGENTS.md this is a rule. "The fix is now on main" is about the fix.
  if (ctx.doc.kind !== "handoff") return [];
  const out: Finding[] = [];
  for (const c of claimsOf(ctx, "branch")) {
    if (!/\b(?:currently on|current branch|checked out(?: on)?)\b[^.;`]{0,30}`?$/i.test(c.before)) continue;
    if (/\b(?:if|when|once|before|after|until|unless|never|not|should|must)\b/i.test(c.before)) continue;
    if (!(await exists(ctx.repo, c.value))) continue;
    const trees = await ctx.repo.text(["worktree", "list", "--porcelain"]);
    if (trees.includes(`refs/heads/${c.value}\n`) || trees.endsWith(`refs/heads/${c.value}`)) continue;
    out.push(finding("stale", "branch.current", c, `This says ${c.value} is checked out, but the repo is on ${(await ctx.repo.branch()) || "a detached HEAD"}.`));
  }
  return out;
};

const UNPUSHED = /\b(?:not (?:yet )?(?:been )?pushed|(?<!\bno )unpushed)\b/i;
/** "Ran on 15 Dec on the unpushed branch" is about that day. */
const WAS_UNPUSHED = /\b(?:ran|was|were|made|built|done|tested|tried|happened)\b[^.;]*\bunpushed\b/i;
/** Only as a full statement, so "local only settings" does not count. */
const LOCAL_ONLY = /\b(?:local[- ]only|only (?:exists? )?local(?:ly)?|(?:exists? |lives? |kept )only on (?:this|my) (?:machine|mac|laptop|computer))\b(?=\s*(?:[*_)]*[.,;:!)]|$|and\b|so\b|until\b|for now\b))/i;

/** "Not pushed" or "local only", for work that has since been pushed. */
export const notPushed: Check = async (ctx) => {
  const out: Finding[] = [];
  for (const c of [...claimsOf(ctx, "branch"), ...claimsOf(ctx, "commit")]) {
    // "The commit after abc1234 is not pushed" is about another commit.
    if (WAS_UNPUSHED.test(c.sentence) || /\b(?:after|since|before|on top of|ahead of|behind)\s+`?$/i.test(c.before)) continue;
    if (!UNPUSHED.test(c.sentence) && !(ctx.doc.kind === "handoff" && LOCAL_ONLY.test(c.sentence.trimEnd()))) continue;
    const merge = c.kind === "branch" ? (await ctx.repo.merges()).get(c.value) : undefined;
    if (merge && (await ctx.repo.mainline()).startsWith("origin/")) {
      out.push(finding("stale", "work.pushed", c, `This says ${c.value} is not pushed, but it was pushed and merged in ${merge}.`));
    } else if (c.kind === "commit" && (await ctx.repo.text(["branch", "-r", "--contains", c.value]))) {
      out.push(finding("stale", "work.pushed", c, `This says ${c.value} is not pushed, but it is on the remote.`));
    } else if (c.kind === "branch" && (await ctx.repo.remoteBranches()).has(c.value)) {
      // Commits made here since the push are still only local, so the claim may be about those.
      const local = (await ctx.repo.localBranches()).has(c.value);
      if (local && !(await ctx.repo.isAncestor(`refs/heads/${c.value}`, `refs/remotes/origin/${c.value}`))) continue;
      out.push(finding("stale", "work.pushed", c, `This says ${c.value} is only local, but all of it is on the remote.`));
    }
  }
  return out;
};

/** "The working tree is clean" and "nothing is committed yet". */
export const tree: Check = async (ctx) => {
  // In AGENTS.md, "the tree is clean" is a rule to follow, not a report.
  if (ctx.doc.kind !== "handoff") return [];
  const out: Finding[] = [];
  const self = relative(ctx.repo.root, ctx.doc.file);
  for (const b of prose(ctx)) {
    // Exceptions and other checkouts change what "clean" means.
    const clean = /\b(?:working tree|worktree|tree) (?:is )?(?:now )?clean\b(?!,? (?:apart|except|other|aside|but))|\bno uncommitted changes\b/i.exec(b.text);
    if (clean && !/\b(?:should|must|if|when|before|until|ensure|check|keep|leave|was)\b/i.test(b.text)) {
      const dirty = (await ctx.repo.dirty()).filter((d) => d.path !== self);
      if (dirty.length) {
        const shown = dirty.slice(0, 3).map((d) => d.path).join(", ");
        out.push(finding("stale", "tree.dirty", { line: lineOf(b, clean.index) }, `This says the working tree is clean, but ${plural(dirty.length, "path")} changed: ${shown}${dirty.length > 3 ? ", …" : ""}.`));
      }
    }
    const none = /\bnothing (?:is|has been) committed\b|\bno commits yet\b/i.exec(b.text);
    if (none && !self.startsWith("..")) {
      // The file being committed, unchanged since, is proof on its own.
      const own = await ctx.repo.text(["log", "-1", "--format=%h", "--", self]);
      const edited = (await ctx.repo.dirty()).some((d) => d.path === self);
      if (own && !edited) out.push(finding("stale", "work.committed", { line: lineOf(b, none.index) }, `This says nothing is committed, but this file itself was committed in ${own}.`));
    }
  }
  return out;
};

/** "The latest release is v1.2.0", when a newer one is out. */
export const release: Check = async (ctx) => {
  const out: Finding[] = [];
  let newest: string | null = null;
  for (const b of prose(ctx)) {
    const m = /\b(?:latest|current|newest) (?:release|version|tag)\b[^.\n|]{0,20}?\bv?(\d+\.\d+\.\d+)(?![\w.]*\d-)/i.exec(b.text);
    // "The latest version of Bun (1.1.0)" is about Bun.
    if (!m || /\b(?:of|for|from)\b/i.test(m[0]) || /\b(?:assum\w+|suppos\w+|if|e\.g\.)[^.;]{0,30}$/i.test(b.text.slice(0, m.index))) continue;
    newest ??= [...(await ctx.repo.list(["tag"])), ctx.github?.release ?? ""]
      .map((t) => /^v?(\d+\.\d+\.\d+)$/.exec(t)?.[1] ?? "")
      .filter(Boolean)
      .sort(compareVersions)
      .at(-1) ?? "";
    if (newest && compareVersions(newest, m[1]) > 0) {
      out.push(finding("stale", "release.behind", { line: lineOf(b, m.index) }, `This calls ${m[1]} the latest, but ${newest} is out.`));
    }
  }
  return out;
};

const compareVersions = (a: string, b: string) => {
  const [x, y] = [a.split("."), b.split(".")];
  return +x[0] - +y[0] || +x[1] - +y[1] || +x[2] - +y[2];
};

/**
 * What landed after the handoff was last written. Age alone proves nothing
 * wrong, so this is never "stale", and it stays quiet when the file already
 * names the newest commit.
 */
export const freshness: Check = async (ctx) => {
  if (ctx.doc.kind !== "handoff") return [];
  const out: Finding[] = [];
  const top = ctx.doc.blocks.slice(0, 6);
  if (!top.some((b) => parseDate(b.text))) {
    out.push(finding("note", "date.missing", { line: 1 }, `There is no full date near the top, so a reader cannot tell how old this is. Add "updated ${formatDate(ctx.now)}".`));
  }
  const log = await landedSince(ctx);
  if (!log.length) return out;
  // Search the text itself: a sha that is all digits is not read as a claim.
  if (ctx.doc.source.includes(log[0].sha.slice(0, 7))) return out;
  // "handoff-2026-09-03.md" is a record of that day, so of course work followed.
  const dated = parseDate(basename(ctx.doc.file));
  const latest = log.slice(0, 3).map((l) => `"${l.subject}"`).join(", ");
  out.push(finding(log.length >= 10 && !dated ? "suspect" : "note", "handoff.behind", { line: 1 }, `${plural(log.length, "commit")} landed after this was last written.`, `Newest: ${latest}.`));
  return out;
};

/**
 * The folder a handoff is about. "formal/HANDOFF.md" covers formal/, and
 * "plugins/a/docs/HANDOFF.md" covers plugins/a/. One in docs/ covers the repo.
 */
export function coveredBy(self: string): string {
  const parts = self.split(/[\\/]/).slice(0, -1);
  const kept = parts.findIndex((p) => /^\.|docs?$|^(?:notes|plans?|planning|handoffs?|memory)$/i.test(p));
  return (kept < 0 ? parts : parts.slice(0, kept)).join("/");
}

/** Commits on HEAD since the file was last written, newest first. */
export async function landedSince(ctx: Pick<Context, "doc" | "repo">): Promise<{ sha: string; subject: string }[]> {
  const self = relative(ctx.repo.root, ctx.doc.file);
  let range: string[] | null = null;
  if (!self.startsWith("..") && !(await ctx.repo.dirty()).some((d) => d.path === self)) {
    const last = await ctx.repo.text(["log", "-1", "--format=%H", "--", self]);
    if (last) range = [`${last}..HEAD`];
  }
  // Untracked, edited or outside the repo: the clock on the file is all we have.
  // Git dates have no fractions, so round up or a commit made just before counts.
  range ??= [`--since=${Math.ceil((await stat(ctx.doc.file)).mtimeMs / 1000)}`, "HEAD"];
  const about = self.startsWith("..") ? "" : coveredBy(self);
  const lines = await ctx.repo.list(["log", "--format=%H%x09%s", ...range, ...(about ? ["--", `:(top)${about}`] : [])]);
  return lines.map((l) => ({ sha: l.slice(0, 40), subject: l.slice(41) }));
}
