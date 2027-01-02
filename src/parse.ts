import type { Block, Claim, ClaimKind, Zone } from "./types.ts";
import { markPast } from "./history.ts";
import { lineOf, sentenceAt, withoutCode } from "./text.ts";

const MARKER = /<!--\s*baton:(durable|volatile|ignore)\s*-->/;
const DURABLE_HEADING = /\b(?:rules?|direction|principles?|approval boundar\w+|non-negotiable)\b/i;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*$/;
const FENCE = /^\s*(`{3,}|~{3,})\s*([\w+-]*)/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[a-z]?[.)])\s+/;

/**
 * Split a file into blocks, tracking the zone and heading of each.
 *
 * A durable marker lasts until the matching volatile marker, across headings.
 * If it is never closed it covers one section only, so a forgotten marker
 * cannot switch checking off for the rest of the file. A heading that names
 * rules or direction is durable without a marker.
 */
export function readBlocks(source: string): Block[] {
  const lines = source.split(/\r?\n/);
  const blocks: Block[] = [];
  let heading = "";
  let headingLine = 0;
  let headingDurable: number | null = null;
  let marked: "closed" | "open" | null = null;
  let openLevel: number | null = null;
  let fence: string | null = null;
  let lang = "";
  let ignoreNext = false;
  let current: Block | null = null;

  const zone = (): Zone => (marked || headingDurable !== null ? "durable" : "volatile");
  const push = (text: string, line: number, type: Block["type"]): Block => {
    const block = { text, line, type, lang, zone: zone(), heading, headingLine, ignored: ignoreNext, past: false };
    blocks.push(block);
    ignoreNext = false;
    return block;
  };

  lines.forEach((text, i) => {
    const line = i + 1;
    const f = FENCE.exec(text);
    if (fence) {
      if (f && f[1].startsWith(fence) && !f[2]) fence = null;
      else if (text.trim()) push(text, line, "code");
      return;
    }
    if (f) {
      [fence, lang, current] = [f[1], f[2].toLowerCase(), null];
      return;
    }

    // A marker quoted in backticks is being talked about, not used.
    const marker = MARKER.exec(withoutCode(text));
    if (marker) {
      const alone = text.replace(MARKER, "").trim() === "";
      if (marker[1] === "volatile") marked = null;
      if (marker[1] === "durable") {
        const next = lines.slice(line).find((l) => /<!--\s*baton:(?:durable|volatile)\s*-->/.test(l));
        marked = next?.includes("volatile") ? "closed" : "open";
        openLevel = null;
      }
      if (marker[1] === "ignore") ignoreNext = alone;
      if (alone) {
        current = null;
        return;
      }
    }

    const h = HEADING.exec(text);
    if (h) {
      const level = h[1].length;
      if (marked === "open") {
        if (openLevel === null) openLevel = level;
        else if (level <= openLevel) marked = null;
      }
      if (headingDurable !== null && level <= headingDurable) headingDurable = null;
      if (headingDurable === null && level > 1 && DURABLE_HEADING.test(h[2])) headingDurable = level;
      [heading, headingLine, current] = [h[2], line, null];
      lang = "";
      push(text, line, "heading");
      return;
    }

    if (!text.trim()) {
      current = null;
      return;
    }
    // A list item or table row starts its own block; anything else continues
    // the block above it.
    const own = LIST_ITEM.test(text) || /^\s*\|/.test(text) || /^@\S+$/.test(text);
    if (current && !own) current.text += `\n${text}`;
    else {
      lang = "";
      current = push(text, line, "text");
    }
    if (marker?.[1] === "ignore") current.ignored = true;
  });

  markPast(blocks);
  return blocks;
}

const PM_RUN = /^(npm|pnpm|yarn|bun)\s+(?:(?:--prefix|-C|--filter|--cwd|-w)\s+\S+\s+)?(?:run(?:-script)?\s+(?:(?:--prefix|-C|--filter|--cwd|-w|--workspace)[\s=]+\S+\s+)?(\w[\w:.-]*)(?=\s|$)|(test|start)\b)/;
const PM_SHORTHAND = /^(pnpm|yarn)\s+(build|dev|lint|format|typecheck)(?=\s|$)/;
const DENO_TASK = /^deno\s+task\s+([A-Za-z0-9][\w:.-]*)(?=\s|$)/;
const FILE_RUNNER = /^(?:node|python3?|bash|sh|zsh|tsx|bun|deno run|swift|uv run(?:\s+python3?)?)\s+/;
const NAME = "[A-Za-z0-9][\\w.-]*(?:/[\\w.-]+)*";
const BRANCH_IN_PROSE = new RegExp(
  `\\b(?:branch(?:es)?)(?:\\s+(?:is|called|named))?(?:\\s*:\\s*|\\s+)(?:\\*\\*)?(?:\`(${NAME})\`|(${NAME.replace(")*", ")+")}))`,
  "gi",
);
const BRANCHY = /^(?:feat|feature|fix|chore|docs|refactor|test|ci|release|hotfix|design)\/[\w.-]+$/;
const EXT = /\.(?:tsx?|jsx?|mjs|cjs|jsonc?|mdx?|py|swift|sh|ya?ml|html|css|toml|lock|txt|csv|png|svg|zip|astro|vue|go|rs|c|h|cpp|java|kt|rb|php|cs|sql|xlsx|pdf|plist)$/;
const GH_URL = /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(issues|pull)\/(\d+)/g;
const ADVISORY = /\bGHSA(?:-[a-z0-9]{4}){3}\b/g;
const HASH_REF = /(?:(\b[\w.-]+(?:\/[\w.-]+)?)\s*)?#(\d{1,6})\b/g;
const NUMBERED = /\b(\d[\d,]*)\s+(?:(\w+)\s+)?(views|checks|tests|suites|replays|assertions|specs)\b/gi;
/** A target may hold one level of brackets, as in Next.js's `app/(shop)/page.tsx`. */
const LINK = /\[[^\]\n]*\]\(\s*<?((?:[^()<>\s]|\([^()\s]*\))+)>?(?:\s+"[^"]*")?\s*\)/g;
/** Reference link definition: `  [id]: docs/gone.md "title"`. Four spaces is an indented code block. */
const LINK_DEF = /^([ ]{0,3})(\[(?!\^)[^\]\n]+\]:[ \t]*(?:<([^<>\n]+)>|([^\s<>\n]+))(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*)$/gm;
const NON_REPO_LINK = /^(?:[a-z][a-z0-9+.-]*:|#|\/)/i;

/** Words before "#12" that mean "in this repo" rather than naming another one. */
const REF_WORD = /^(?:prs?|pull|requests?|issues?|mrs?|and|or|to|in|see|with|from|by|merged?|closed?|open(?:ed)?|draft|fix(?:es|ed)?|of|on|for|is|the|after|before|until|both|also|then|while|as|via|at|against|once|when|if|watch|review|closes?|like|than|behind|under|this|that|now)$/i;

/**
 * Pull checkable claims out of a file.
 *
 * Extraction is deliberately conservative. Paths and commands are only read
 * from code, and a commit-like token must contain a hex letter, so ordinary
 * numbers are never mistaken for shas. A missed claim costs nothing; a false
 * one costs trust in every other finding.
 */
export function extractClaims(blocks: Block[]): Claim[] {
  const claims: Claim[] = [];
  const aliases = repoAliases(blocks);
  let header = "";

  for (const block of blocks) {
    if (block.ignored) continue;
    const { text } = block;
    // In a table with a repo column, each row says whose PRs it lists.
    const row = /^\s*\|/.test(text);
    if (!row) header = "";
    else header ||= text;
    const rowRepo = row && /^\s*\|\W*repo(?:sitor(?:y|ies)|s)?\b/i.test(header) ? /[\w.-]+(?=\W*\|)/.exec(text)?.[0] ?? "" : "";
    const add = (kind: ClaimKind, index: number, raw: string, value: string, meta: Record<string, string> = {}) => {
      const [start, end] = sentenceAt(text, index);
      claims.push({
        kind,
        raw,
        value,
        line: lineOf(block, index),
        block,
        at: index,
        // A script called `remove-old` does not make the sentence about removal.
        sentence: block.type === "code" ? "" : withoutCode(text.slice(start, end)),
        before: text.slice(start, index),
        after: text.slice(index + raw.length, end),
        meta: rowRepo ? { rowRepo, ...meta } : meta,
      });
    };

    if (block.type === "code") {
      if (["", "sh", "bash", "zsh", "shell", "console"].includes(block.lang)) {
        // An untagged fence is often output or a diagram, so only take lines
        // that start with a known runner.
        const cmd = text.trim().replace(/^\$\s+/, "").replace(/\s#\s.*$/, "");
        if (block.lang || PM_RUN.test(cmd) || DENO_TASK.test(cmd) || FILE_RUNNER.test(cmd)) command(cmd, text.indexOf(cmd), add);
      }
      continue;
    }

    const box = /^\s*[-*]\s*\[([ xX])\]\s*(.*)/s.exec(text);
    if (box) add("checkbox", 0, box[2], box[1] === " " ? "open" : "done");

    const imported = /^@([\w~./-]+)$/.exec(text.trim());
    if (imported) add("link", text.indexOf("@"), text.trim(), imported[1], { import: "yes" });

    // Blank out code and URLs, keeping length, so prose patterns cannot match
    // inside them and indexes stay right.
    const noCode = withoutCode(text);
    const prose = noCode.replace(/https?:\/\/\S+/g, (s) => " ".repeat(s.length));

    for (const m of noCode.matchAll(LINK)) {
      if (NON_REPO_LINK.test(m[1])) continue;
      add("link", m.index, m[0], m[1]);
    }
    for (const m of noCode.matchAll(LINK_DEF)) {
      const target = m[3] ?? m[4];
      if (NON_REPO_LINK.test(target) || !looksLikeRefPath(target)) continue;
      add("link", m.index + m[1].length, m[2], target);
    }
    for (const m of text.matchAll(GH_URL)) {
      add("ref", m.index, m[0], m[4], { owner: m[1], repo: m[2], label: `${m[2]}#${m[4]}` });
    }
    const advisoryRepo = /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/security\/advisories\//.exec(text);
    for (const m of prose.matchAll(ADVISORY)) {
      const known = advisoryRepo ?? aliases.get(m[0]);
      if (known) add("ref", m.index, m[0], m[0], { owner: known[1], repo: known[2], label: m[0], advisory: "yes" });
    }
    hashRefs(prose, aliases, add);

    for (const m of text.matchAll(/(?<![\w/.#-])([0-9a-f]{7,40})(?![\w/-]|\.\w)/g)) {
      if (!/[a-f]/.test(m[1]) || !/\d/.test(m[1])) continue;
      if (inUrl(text, m.index)) continue;
      add("commit", m.index, m[1], m[1]);
    }

    for (const m of text.matchAll(/`([^`]+)`/g)) {
      const span = m[1].trim();
      const at = m.index + 1;
      if (/^(?:~|\/Users|\/home)\//.test(span)) add("path", at, span, span.replace(/\/$/, ""), { absolute: "yes" });
      else if (/\s/.test(span)) command(span, at, add);
      else if (BRANCHY.test(span) && !EXT.test(span) && !span.endsWith("...")) add("branch", at, span, span);
      else if (looksLikePath(span)) add("path", at, span, cleanPath(span));
    }
    for (const m of text.matchAll(BRANCH_IN_PROSE)) {
      const name = (m[1] ?? m[2]).replace(/[.\-/]+$/, "");
      // "feature/..." is a pattern, not a branch.
      if (EXT.test(name) || /\/?\.\.\.$/.test(m[1] ?? m[2])) continue;
      // Without backticks, "branch creation/push" is two words, not a name.
      if (!m[1] && !BRANCHY.test(name) && !/[-\d]/.test(name)) continue;
      add("branch", m.index + m[0].indexOf(name), name, name);
    }

    for (const m of prose.matchAll(NUMBERED)) {
      const [start] = sentenceAt(text, m.index);
      const subject = subjectOf(text.slice(start, m.index));
      const unit = m[3].toLowerCase();
      // "Unit tests (97 tests)" names the unit twice and the subject not at all.
      if (!subject || subject.replace(/s$/, "") === unit.replace(/s$/, "")) continue;
      add("metric", m.index, m[0], m[1].replace(/,/g, ""), { unit: `${m[2] ?? ""} ${unit}`.trim().toLowerCase(), subject });
    }
  }

  return dedupe(claims);
}

type Add = (kind: ClaimKind, index: number, raw: string, value: string, meta?: Record<string, string>) => void;

/** Read the scripts, make targets and files that a shell command relies on. */
function command(cmd: string, at: number, add: Add): void {
  let base = "";
  let offset = 0;
  for (const part of cmd.split(/(\s*(?:&&|\|\||;|\|)\s*)/)) {
    const text = part.trim();
    const index = at + offset + (part.length - part.trimStart().length);
    offset += part.length;
    const cd = /^cd\s+([\w./-]+)$/.exec(text);
    if (cd) {
      base = cd[1];
      add("path", index, text, cleanPath(cd[1]), { command: "yes" });
      continue;
    }
    // "cd <your-app>" and "cd $APP" could be anywhere, and so could what runs there.
    if (/^cd\s+["']?[<$]/.test(text)) return;
    const denoTask = DENO_TASK.exec(text);
    if (denoTask) {
    add("task", index, text, denoTask[1], { base });
    continue;
    }
    const pm = PM_RUN.exec(text);
    if (pm) {
      const name = pm[2] ?? pm[3];
      // Bun runs files this way too.
      if (pm[1] === "bun" && EXT.test(name)) {
        add("path", index, text, cleanPath(name), { command: "yes", base });
        continue;
      }
      // Bun and yarn run test and start differently, so only npm's count.
      if (pm[2] || pm[1] === "npm") add("script", index, text, name, { pm: pm[1], base });
      continue;
    }
    const shorthand = PM_SHORTHAND.exec(text);
    if (shorthand) {
      add("script", index, text, shorthand[2], { pm: shorthand[1], base, shorthand: "yes" });
      continue;
    }
    const make = /^make\s+([a-zA-Z][\w-]*)$/.exec(text);
    if (make) {
      add("make", index, text, make[1], { base });
      continue;
    }
    const words = text.replace(FILE_RUNNER, "").split(/\s+/);
    const ran = FILE_RUNNER.test(text) ? words.find((w) => !w.startsWith("-")) : words[0];
    if (ran && /^\.?[\w][\w./-]*\/[\w.-]+$|^[\w-]+\.(?:py|m?js|ts|sh)$/.test(ran) && EXT.test(ran)) {
      add("path", index, text, cleanPath(ran), { command: "yes", base });
    }
  }
}

/** "#12" belongs to this repo unless a repo name sits in front of it. */
function hashRefs(prose: string, aliases: Map<string, RegExpExecArray>, add: Add): void {
  let last: { owner: string; repo: string } | null = null;
  let lastEnd = -1;
  for (const m of prose.matchAll(HASH_REF)) {
    const word = m[1] ?? "";
    const at = m.index + m[0].lastIndexOf("#");
    const between = lastEnd >= 0 ? prose.slice(lastEnd, at) : "";
    let owner = "";
    let repo = "";
    if (word && !REF_WORD.test(word)) {
      const known = aliases.get(word.toLowerCase());
      if (known) [owner, repo] = [known[1], known[2]];
      else if (word.includes("/")) [owner, repo] = word.split("/");
      // An unknown name in front of the number: we cannot tell whose it is.
      else {
        last = null;
        continue;
      }
    } else if (last && /^\s*(?:,|and|&|or|,\s*and)?\s*$/.test(between)) {
      // "Tracker #1081 and #1086": the second belongs to the same repo.
      ({ owner, repo } = last);
    }
    last = { owner, repo };
    lastEnd = at + m[2].length + 1;
    add("ref", at, `#${m[2]}`, m[2], owner ? { owner, repo, label: `${repo}#${m[2]}` } : { label: `#${m[2]}` });
  }
}

/** Repos and advisories the file links to, so "Tracker #1081" can be resolved. */
function repoAliases(blocks: Block[]): Map<string, RegExpExecArray> {
  const out = new Map<string, RegExpExecArray>();
  const clash = new Set<string>();
  for (const { text } of blocks) {
    for (const m of text.matchAll(/https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)(?:\/security\/advisories\/(GHSA[\w-]+))?/g)) {
      const name = m[2].toLowerCase();
      const seen = out.get(name);
      if (seen && seen[1].toLowerCase() !== m[1].toLowerCase()) clash.add(name);
      out.set(name, m as RegExpExecArray);
      out.set(`${m[1]}/${m[2]}`.toLowerCase(), m as RegExpExecArray);
      if (m[3]) out.set(m[3], m as RegExpExecArray);
    }
  }
  for (const name of clash) out.delete(name);
  return out;
}

const VAGUE = /^(?:verified|passing|checked|done|full|with|from|about|over|under|only|also|then|than|that|this|these|those|pass(?:ed|es)?|runs?|total|were|have|has|been|into|after|before|now|green|first|last|each|every|some|more|most|other|adds?|added)$/;

/**
 * What a count is a count of: the script just before it, or failing that the
 * word just before it. "`overflow.mjs` (1,050 views)" and "overflow 770 views"
 * share the subject "overflow".
 */
function subjectOf(before: string): string {
  const script = /([\w-]+)\.(?:m?js|ts|py|sh)`?\s*\(?$/.exec(before);
  if (script) return script[1].toLowerCase();
  const word = /([A-Za-z][\w-]{3,})\s+\(?$/.exec(before)?.[1].toLowerCase() ?? "";
  return VAGUE.test(word) ? "" : word;
}

function cleanPath(s: string): string {
  return s
    .replace(/#L?\d.*$/, "")
    .replace(/:\d+(?:[-:]\d+)*$/, "")
    .replace(/^\.\//, "")
    .replace(/\/$/, "");
}

function looksLikePath(s: string): boolean {
  if (/[*{}<>|$=,…()"'\\]|\.\.\.|:\/\//.test(s)) return false;
  // Scoped packages, absolute routes, email-like tokens and flags.
  if (/^[@/#-]/.test(s) || /^[\w.-]+@/.test(s)) return false;
  return s.includes("/") || EXT.test(cleanPath(s));
}

function looksLikeRefPath(target: string): boolean {
  const path = target.replace(/[#?].*$/, "");
  if (!looksLikePath(path)) return false;
  // A bare slash alone ("n/a", "yes/no") is prose shorthand unless anchored or typed as a file/dir.
  return /^(?:\.\.?\/)/.test(path) || path.endsWith("/") || EXT.test(cleanPath(path));
}

function inUrl(text: string, index: number): boolean {
  return /https?:\/\/\S*$/.test(text.slice(Math.max(0, index - 2000), index));
}

/** A repeated mention on one line is one claim. */
function dedupe(claims: Claim[]): Claim[] {
  const seen = new Set<string>();
  return claims.filter((c) => {
    const key = `${c.kind}:${c.meta.repo ?? ""}:${c.value}:${c.line}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
