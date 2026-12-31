import { readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import type { DocKind } from "./types.ts";

/** Folders that hold copies, output or other people's code. */
const SKIP = new Set(["node_modules", "dist", "build", "out", "vendor", "target", "coverage", "venv", "__pycache__", "Library", "DerivedData", "Pods"]);
/** Frozen copies are meant to be out of date. */
const FROZEN = /(?:^|[-_])(?:archived?|baseline|snapshot|backup|history)s?$/i;
const HIDDEN_OK = new Set([".github", ".claude", ".cursor"]);

const HANDOFF = /^(?:HANDOFF(?:[-_ ].*)?|handoff(?:-.*\d{4}-\d{2}-\d{2})?|STATE|STATUS|PROJECT_CONTEXT|PROJECT_STATUS)\.md$/;
const INSTRUCTIONS = /^(?:AGENTS|CLAUDE|GEMINI|copilot-instructions)\.md$/;

/** A slash command, skill or template for handoffs is not a handoff. */
const TOOLING = /\/\.[\w-]+\/(?:.*\/)?(?:commands|skills|agents|prompts)\/|\/(?:commands|prompts|templates?)\/[^/]+$|template[^/]*$/i;
/** People write HANDOFF.md. In these folders, handoff.md is a part of a tool that writes them. */
const TOOL_PART = /\/(?:skills|commands|prompts|templates?|fixtures)\/(?:.*\/)?handoff\.md$/;

/** Whether a folder holds copies, output or other people's code. */
const passOver = (name: string) =>
  SKIP.has(name) || FROZEN.test(name) || (name.startsWith(".") && !HIDDEN_OK.has(name));

/** Whether a path, relative to its repo, is one that Baton would look at. */
export const inScope = (path: string) => !path.split(/[\\/]/).slice(0, -1).some(passOver);

/** Which kind of file this is, or null when Baton has no business reading it. */
export function docKind(file: string): DocKind | null {
  // On Windows, join() hands us backslashes; the patterns below use slashes.
  const path = file.replace(/\\/g, "/");
  const name = basename(path);
  if (HANDOFF.test(name)) return TOOLING.test(path) || TOOL_PART.test(path) ? null : "handoff";
  if (INSTRUCTIONS.test(name) || /\/\.cursor\/rules\/[^/]+\.mdc?$/.test(path)) return "instructions";
  if (/\/\.github\/instructions\/(?:[^/]+\/)*[^/]+\.instructions\.md$/.test(path)) return "instructions";
  return null;
}

/**
 * Find handoffs and instruction files under a folder. With `nested` on, look
 * inside every repo found on the way, but not inside a clone kept within
 * another repo: that is reference material, not a project.
 */
export async function discover(
  dir: string,
  opts: { depth?: number; nested?: boolean; skip?: string[] } = {},
): Promise<string[]> {
  const { depth = 4, nested = false, skip = [] } = opts;
  const out: string[] = [];
  const walk = async (at: string, level: number, inRepo: boolean): Promise<void> => {
    const entries = await readdir(at, { withFileTypes: true }).catch(() => []);
    const git = entries.find((e) => e.name === ".git");
    if (git && level > 0 && (!nested || (inRepo && git.isDirectory()))) return;
    await Promise.all(
      entries.map((e) => {
        const path = join(at, e.name);
        if (e.isFile()) {
          if (docKind(path)) out.push(path);
          return;
        }
        if (!e.isDirectory() || level >= depth || passOver(e.name) || skip.includes(e.name)) return;
        return walk(path, level + 1, inRepo || (level > 0 && Boolean(git)));
      }),
    );
  };
  await walk(dir, 0, false);
  // Handoffs first: they are what goes stale, and what a session reads first.
  const rank = (f: string) => (docKind(f) === "handoff" ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || a.split("/").length - b.split("/").length || a.localeCompare(b));
}
