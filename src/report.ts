import { relative } from "node:path";
import type { Finding, Result, Severity } from "./types.ts";
import { plural } from "./text.ts";

const COLOUR: Record<Severity, string> = { stale: "31", suspect: "33", note: "2" };
const KINDS: Record<string, string> = {
  commit: "commit", branch: "branch", ref: "PR/issue ref", path: "path", link: "link",
  script: "script", make: "make target", task: "Deno task", metric: "count", checkbox: "checkbox",
};

export interface ReportOptions {
  cwd: string;
  colour: boolean;
  notes: boolean;
}

export const count = (results: Result[], severity: Severity) =>
  results.reduce((n, r) => n + r.findings.filter((f) => f.severity === severity).length, 0);

/** File names and titles can hold codes that repaint a terminal. */
const plain = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, " ");

/** `file:line`, relative when that is shorter, so terminals make it clickable. */
function place(file: string, line: number, cwd: string): string {
  const rel = relative(cwd, file);
  return `${rel && !rel.startsWith("../..") ? rel : file}:${line}`;
}

export function formatReport(results: Result[], opts: ReportOptions): string {
  const paint = (code: string, s: string) => (opts.colour ? `\x1b[${code}m${s}\x1b[0m` : s);
  const out: string[] = [];
  const shown = (f: Finding) => opts.notes || f.severity !== "note";

  for (const r of results) {
    const findings = r.findings.filter(shown);
    if (!findings.length) continue;
    const places = findings.map((f) => place(r.file, f.line, opts.cwd));
    const width = Math.max(...places.map((p) => p.length));
    const rules = Math.max(...findings.map((f) => f.rule.length));
    findings.forEach((f, i) => {
      out.push(`${places[i].padEnd(width)}  ${paint(COLOUR[f.severity], f.severity.padEnd(7))}  ${f.rule.padEnd(rules)}  ${plain(f.detail ? `${f.message} ${f.detail}` : f.message)}`);
    });
    out.push("");
  }

  const skipped = new Set(results.flatMap((r) => r.skipped));
  for (const s of skipped) out.push(paint("2", `not checked  ${s}`));
  if (skipped.size) out.push("");

  const [stale, suspect, note] = (["stale", "suspect", "note"] as const).map((s) => count(results, s));
  const totals: Record<string, number> = {};
  for (const r of results) for (const [k, n] of Object.entries(r.checked)) totals[k] = (totals[k] ?? 0) + n;
  const looked = Object.entries(totals).map(([k, n]) => plural(n, KINDS[k] ?? k)).join(", ");
  const verdict = stale || suspect
    ? `${paint(stale ? "31" : "33", `${stale} stale, ${suspect} suspect`)}`
    : paint("32", "Nothing stale found");
  const hidden = note && !opts.notes ? ` ${plural(note, "note")} hidden (--notes).` : "";
  out.push(`${verdict} in ${plural(results.length, "file")}. Checked ${looked || "no claims"}.${hidden}`);
  return out.join("\n");
}

const AGENT_LIMIT = 15;

/**
 * Plain text for an agent. It asks the agent to offer the fix, because Baton
 * itself never edits and a person has to say yes. `opened` is set when the
 * agent has just read or changed the files, so it may have written the line.
 */
export function formatForAgent(results: Result[], cwd: string, opened = false): string | null {
  const lines: string[] = [];
  for (const r of results) {
    for (const f of r.findings) {
      if (f.severity === "note") continue;
      lines.push(`- ${place(r.file, f.line, cwd)} (${f.severity}): ${plain(f.message)}`);
    }
  }
  if (!lines.length) return null;
  const n = lines.length;
  const extra = n > AGENT_LIMIT ? `\n- and ${n - AGENT_LIMIT} more; run \`baton\` to see them.` : "";
  const subject = opened ? "the file you just opened or changed" : "this repo's handoff and instruction files";
  const own = opened ? "\n- If you wrote one of these lines in this session, correct it now. No need to ask, unless the user gave you its wording: then keep it and ask." : "";
  return `Baton checked ${subject} against git and GitHub. ${plural(n, "claim")} ${n === 1 ? "looks" : "look"} out of date. "stale" means git or GitHub contradicts it; "suspect" means strong evidence, not proof.
${lines.slice(0, AGENT_LIMIT).join("\n")}${extra}

What to do:
- Do not rely on them. Check the real state first.${own}
- Carry on with the user's request. In your next reply, add one or two sentences saying how many claims are out of date, with an example, and ask if they want them fixed. Ask once in a session, not once per file.
- Until the user says yes, do not edit lines that were there before. After a yes, confirm each claim yourself, change only the lines that are wrong, and leave rules, plans and approval boundaries as they are.
- If you are a subagent, do not ask. Tell the agent that called you.`;
}
