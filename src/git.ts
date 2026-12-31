import { execFile } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

/**
 * Run a command and return stdout. Never goes through a shell, and never
 * throws: a null result means "could not find out", which callers must not
 * read as an answer.
 */
export async function run(
  cmd: string,
  args: string[],
  opts: { cwd?: string; timeout?: number; input?: string; keepOutput?: boolean; onTimeout?: () => void } = {},
): Promise<string | null> {
  await slot();
  const started = performance.now();
  try {
    return await new Promise((resolve) => {
      const child = execFile(
        cmd,
        args,
        {
          cwd: opts.cwd,
          env: ENV,
          timeout: opts.timeout ?? 20_000,
          maxBuffer: 256 * 1024 * 1024,
        },
        (error, stdout) => {
          if (error?.killed) opts.onTimeout?.();
          resolve(error && !(opts.keepOutput && stdout) ? null : stdout);
        },
      );
      child.stdin?.on("error", () => {});
      child.stdin?.end(opts.input ?? "");
    });
  } finally {
    if (process.env.BATON_TRACE) console.error(`${Math.round(performance.now() - started)}ms ${cmd} ${args.join(" ").slice(0, 160)}`);
    running--;
    waiting.shift()?.();
  }
}

/** Never prompt for a login, and never take a lock another session needs. */
const ENV: NodeJS.ProcessEnv = {
  ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0",
  // Without these, ssh asks for a passphrase on the terminal your agent is using.
  SSH_ASKPASS: "/usr/bin/false", SSH_ASKPASS_REQUIRE: "force",
};
// Git sets these for its own hooks, and they would point every command at that repo.
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_NAMESPACE", "GIT_PREFIX"]) delete ENV[name];

/** Settings that would run a program of the repo's choice, or add lines to the output. */
const QUIET = ["-c", "core.fsmonitor=false", "-c", "log.showSignature=false"];

/** At most this many child processes at once, so a sweep cannot swamp the Mac. */
const LIMIT = 8;
let running = 0;
const waiting: (() => void)[] = [];

async function slot(): Promise<void> {
  while (running >= LIMIT) await new Promise<void>((go) => waiting.push(go));
  running++;
}

/** The repo a folder is in. Walks up for .git, which saves starting a process. */
export function repoRoot(dir: string): string | null {
  for (let at = resolve(dir); ; at = dirname(at)) {
    // An empty .git, as in a folder that was half set up, is not a repo.
    if (existsSync(join(at, ".git", "HEAD")) || (existsSync(join(at, ".git")) && statSync(join(at, ".git")).isFile())) return realpathSync(at);
    if (at === dirname(at)) return null;
  }
}

export const expandHome = (p: string) => p.replace(/^~(?=\/|$)/, homedir());

export interface Removal {
  sha: string;
  date: string;
}

/** Cache a promise-returning getter, so each fact costs one git call at most. */
function once<T>(get: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined;
  return () => (value ??= get());
}

export type Repo = ReturnType<typeof openRepo>;

/**
 * Lazy facts about one repository. Nothing here writes, and nothing runs until
 * a check asks for it, so a file with no branch claims never lists branches.
 */
export function openRepo(root: string, online = true) {
  /** What could not be found out. The report says so, because silence reads as a pass. */
  const gaps = new Set<string>();
  const git = (args: string[], input?: string) =>
    run("git", ["-C", root, ...QUIET, ...args], { input, onTimeout: () => gaps.add("Some git checks: git took too long in this repo.") });
  const text = async (args: string[]) => ((await git(args)) ?? "").trim();
  const list = async (args: string[]) => (await text(args)).split("\n").filter(Boolean);

  const branch = once(() => text(["branch", "--show-current"]));
  const head = once(() => text(["rev-parse", "HEAD"]));

  /** The mainline ref: what origin calls its default, else main or master. */
  const mainline = once(async () => {
    const remote = await text(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
    if (remote) return remote;
    const names = new Set(await list(["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"]));
    return ["origin/main", "main", "origin/master", "master"].find((n) => names.has(n)) ?? "HEAD";
  });
  const mainName = async () => (await mainline()).replace(/^origin\//, "");

  const localBranches = once(async () => new Set(await list(["for-each-ref", "--format=%(refname:short)", "refs/heads"])));
  /**
   * Branches on the remote. The local copy of this list keeps branches the
   * remote has deleted, so ask the remote itself when online.
   */
  const remote = once(async () => {
    if (online) {
      const live = await run("git", ["-C", root, "ls-remote", "--heads", "origin"], { timeout: 8_000 });
      if (live) return { names: new Set([...live.matchAll(/refs\/heads\/(\S+)/g)].map((m) => m[1])), all: true };
      if (live === null && (await list(["remote"])).includes("origin")) gaps.add("Branches on the remote: it did not answer, so this used the list from your last fetch.");
    }
    const refs = await list(["for-each-ref", "--format=%(refname)", "refs/remotes"]);
    // A single-branch clone never hears about the others, so it cannot say that one is gone.
    const fetches = await list(["config", "--get-all", "remote.origin.fetch"]);
    return {
      names: new Set(refs.map((r) => r.replace(/^refs\/remotes\/[^/]+\//, "")).filter((r) => r !== "HEAD")),
      all: !fetches.length || fetches.some((f) => f.includes("refs/heads/*")),
    };
  });
  const remoteBranches = async () => (await remote()).names;
  /** Whether the list above is all of them. */
  const seesAllBranches = async () => (await remote()).all;

  /** Merged branch names, from merge commit subjects, with the merge's sha. */
  const merges = once(async () => {
    const out = new Map<string, string>();
    for (const line of await list(["log", "--merges", "--format=%h%x09%s", await mainline()])) {
      const [sha, subject] = line.split("\t");
      const name =
        /^Merge pull request #\d+ from [^/\s]+\/(\S+)/.exec(subject)?.[1] ??
        /^Merge (?:remote-tracking )?branch '(?:origin\/)?([^']+)'/.exec(subject)?.[1];
      if (name && !out.has(name)) out.set(name, sha);
    }
    return out;
  });

  /** Tracked and untracked files, plus every directory above them. */
  const files = once(async () => {
    const [raw, missing] = await Promise.all([
      git(["ls-files", "-co", "--exclude-standard", "-z"]),
      git(["ls-files", "-d", "-z"]),
    ]);
    const deleted = new Set((missing ?? "").split("\0"));
    const all = new Set<string>();
    const names = new Map<string, string[]>();
    for (const f of (raw ?? "").split("\0")) {
      if (!f || deleted.has(f)) continue;
      all.add(f);
      names.set(basename(f), [...(names.get(basename(f)) ?? []), f]);
      for (let d = dirname(f); d !== "." && !all.has(d); d = dirname(d)) all.add(d);
    }
    return { all, names, suffixes: [...all].map((f) => `/${f}`) };
  });

  /**
   * Every path that was deleted on the way to HEAD, with the newest deletion.
   * This is what turns "I can't find it" into "it was removed in 56f6356".
   */
  const removed = once(async () => {
    const raw = (await git(["log", "--diff-filter=D", "--no-renames", "--name-only", "-z", "--format=%x01%h%x09%cs", "HEAD"])) ?? "";
    const out = new Map<string, Removal>();
    for (const entry of raw.split("\x01").slice(1)) {
      const [headLine, ...paths] = entry.split("\0");
      const [sha, date] = headLine.trim().split("\t");
      for (const p of paths.map((x) => x.replace(/^\n+/, "")).filter(Boolean)) {
        if (!out.has(p)) out.set(p, { sha, date });
        for (let d = dirname(p); d !== "."; d = dirname(d)) if (!out.has(d)) out.set(d, { sha, date });
      }
    }
    return out;
  });

  /** Submodules whose files are not here, so nothing can be said about what is in them. */
  const absentSubmodules = once(async () => {
    const links = (await list(["ls-files", "-s"])).filter((l) => l.startsWith("160000 "));
    return links.map((l) => l.slice(l.indexOf("\t") + 1)).filter((dir) => !existsSync(join(root, dir, ".git")));
  });
  const inAbsentSubmodule = async (path: string) => (await absentSubmodules()).some((dir) => path === dir || path.startsWith(`${dir}/`));

  /** Files that a commit added. */
  const addedIn = async (sha: string) =>
    ((await git(["show", "--no-renames", "--diff-filter=A", "--name-only", "--format=", "-z", sha])) ?? "").split("\0").filter(Boolean);

  /** Which of these shas are commits here. */
  const commits = async (shas: string[]) => {
    const raw = await git(["cat-file", "--batch-check=%(objecttype)"], shas.map((s) => `${s}^{commit}`).join("\n") + "\n");
    if (raw === null) return null;
    const lines = raw.trim().split("\n");
    return new Set(shas.filter((_, i) => lines[i] === "commit" || / ambiguous$/.test(lines[i] ?? "")));
  };

  const isAncestor = async (sha: string, of: string) =>
    (await run("git", ["-C", root, "merge-base", "--is-ancestor", sha, of])) !== null;

  /** The lines of a file as it was at a commit. Empty when it was not there. */
  const old = new Map<string, Promise<Set<string>>>();
  const linesAt = (ref: string, file: string) => {
    const key = `${ref}:${file}`;
    if (!old.has(key)) old.set(key, git(["show", key]).then((text) => new Set((text ?? "").split(/\r?\n/).map((l) => l.trim()))));
    return old.get(key)!;
  };

  /** Local changes, excluding the given paths. */
  const dirty = once(async () => {
    const raw = (await git(["status", "--porcelain", "-z"])) ?? "";
    return raw.split("\0").filter((l) => /^.. /.test(l)).map((l) => ({ code: l.slice(0, 2), path: l.slice(3) }));
  });

  const packages = once(async () => {
    const out: { dir: string; scripts: Record<string, string> }[] = [];
    const { readFile } = await import("node:fs/promises");
    for (const f of (await files()).names.get("package.json") ?? []) {
      try {
        out.push({ dir: dirname(f), scripts: JSON.parse(await readFile(join(root, f), "utf8")).scripts ?? {} });
      } catch {
        // An unreadable package.json is not evidence that a script is missing.
      }
    }
    return out;
  });

  /** owner/name on GitHub. An ssh alias such as "github.com-work" counts. */
  const slugOf = (url: string) => {
    const m = /github\.com(?:-[\w-]+)?(?::\d+)?[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url);
    return m ? { owner: m[1], repo: m[2] } : null;
  };
  const origin = once(async () => slugOf(await text(["remote", "get-url", "origin"])));
  /**
   * The repo that "#12" belongs to. In a fork that is the original, which `gh`
   * records when you clone the fork or run `gh repo set-default`.
   */
  const slug = once(async () => {
    const [, remote, value] = /^remote\.(.+)\.gh-resolved (\S+)$/m.exec(await text(["config", "--get-regexp", "^remote\\..*\\.gh-resolved$"])) ?? [];
    const chosen = !remote ? null
      : value === "base" ? slugOf(await text(["remote", "get-url", remote]))
      : slugOf(`github.com/${value}`);
    return chosen ?? origin();
  });

  return {
    root, online, git, text, list, branch, head, mainline, mainName, localBranches, remoteBranches, seesAllBranches,
    merges, files, removed, inAbsentSubmodule, addedIn, commits, isAncestor, linesAt, dirty, packages, slug, origin, gaps,
  };
}
