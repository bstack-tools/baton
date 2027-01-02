/** Core types for Baton. A file makes claims; Baton checks them against the repo. */

/**
 * How serious a finding is.
 * - stale: the repo or GitHub proves the claim wrong.
 * - suspect: strong evidence, but a person should decide.
 * - note: worth knowing, hidden unless asked for.
 */
export type Severity = "stale" | "suspect" | "note";

/**
 * Durable content is the owner's direction, rules and approval boundaries. It
 * is never flagged for being old. Volatile content describes the current state
 * of the repo, and is the part that rots.
 */
export type Zone = "durable" | "volatile";

/** A handoff describes state. An instruction file (AGENTS.md, CLAUDE.md) gives rules. */
export type DocKind = "handoff" | "instructions";

/**
 * A run of text that reads as one unit: a paragraph, list item, table row,
 * heading, or one line of a code fence. Hard-wrapped prose is joined, so a
 * sentence that spans two lines is still one sentence.
 */
export interface Block {
  text: string;
  /** 1-indexed line of the first character. */
  line: number;
  type: "text" | "heading" | "code";
  /** Fence language, for code blocks. */
  lang: string;
  zone: Zone;
  /** Nearest enclosing heading and its line. */
  heading: string;
  headingLine: number;
  ignored: boolean;
  /** An old log entry. It was true when written and says nothing about now. */
  past: boolean;
}

export type ClaimKind =
  | "commit"
  | "branch"
  | "ref"
  | "path"
  | "link"
  | "script"
  | "make"
  | "task"
  | "metric"
  | "checkbox";

export interface Claim {
  kind: ClaimKind;
  /** The literal text matched, for quoting back. */
  raw: string;
  /** Normalised subject: a sha, a branch name, a path, a number. */
  value: string;
  line: number;
  block: Block;
  /** Where the claim starts in the block's text. */
  at: number;
  /** The sentence the claim sits in, with inline code blanked out. */
  sentence: string;
  /** The same sentence either side of the claim, code included. */
  before: string;
  after: string;
  /** Kind-specific extras, e.g. the repo a PR belongs to, or a metric's unit. */
  meta: Record<string, string>;
}

export interface Finding {
  severity: Severity;
  /** Stable identifier for the rule, e.g. "commit.missing". */
  rule: string;
  line: number;
  /** What the file claims and what is true, in plain words. */
  message: string;
  /** Titles from GitHub and git. Anyone can write one on a public repo, so an agent is not shown them. */
  detail?: string;
}

export interface Doc {
  /** Absolute path. */
  file: string;
  kind: DocKind;
  source: string;
  blocks: Block[];
  claims: Claim[];
}

export interface Result {
  file: string;
  repo: string;
  kind: DocKind;
  findings: Finding[];
  /** Claims examined, by kind, so a clean report says what it looked at. */
  checked: Record<string, number>;
  /** Checks that could not run, and why. An unrun check is not a pass. */
  skipped: string[];
}
