import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { docKind } from "../src/discover.ts";
import { rules, sandbox, type Sandbox } from "./helpers.ts";

/** Lines from popular public repos that Baton once accused wrongly. */

const commit = (s: Sandbox, message: string) => {
  s.git("add", "-A");
  s.git("commit", "-qm", message);
};

test("a link into a submodule that is not checked out", async (t) => {
  const s = sandbox(t);
  s.write("README.md", "x\n");
  commit(s, "Start");
  s.git("update-index", "--add", "--cacheinfo", `160000,${s.git("rev-parse", "HEAD")},core`);
  s.git("commit", "-qm", "Add the core submodule");
  const text = "@core/RULES.md\n\nSee [the core's rules](core/AGENTS.md).";
  assert.deepEqual(rules(await s.check(text, "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("See [the rules](cores/AGENTS.md).", "AGENTS.md")), ["link.broken"]);
  // Once its files are here, a missing one is really missing.
  s.write("core/.git", "gitdir: elsewhere\n");
  assert.deepEqual(rules(await s.check(text, "AGENTS.md")), ["import.missing", "link.broken"]);
});

test("a path that moved into a submodule that is not checked out", async (t) => {
  const s = sandbox(t);
  s.write("core/run.go", "x\n");
  s.write("old/run.go", "x\n");
  commit(s, "Start");
  s.git("rm", "-rq", "core", "old");
  s.git("commit", "-qm", "Move the core out");
  s.git("update-index", "--add", "--cacheinfo", `160000,${s.git("rev-parse", "HEAD")},core`);
  s.git("commit", "-qm", "Add the core submodule");
  assert.deepEqual(rules(await s.check("The entry point is `core/run.go`.")), []);
  assert.deepEqual(rules(await s.check("The entry point is `old/run.go`.")), ["path.missing"]);
});

test("a branch that a single-branch clone cannot see", async (t) => {
  const s = sandbox(t);
  s.write("a.txt", "x\n");
  commit(s, "Start");
  s.git("commit", "-q", "--allow-empty", "-m", "Merge branch 'next'");
  // A merge commit needs two parents to count as one.
  const tree = s.git("rev-parse", "HEAD^{tree}");
  s.git("reset", "-q", "--hard", s.git("commit-tree", tree, "-p", "HEAD", "-p", "HEAD~1", "-m", "Merge branch 'next'"));
  const text = "Continue on branch `next`.";
  assert.deepEqual(rules(await s.check(text)), ["branch.missing"]);
  s.git("remote", "add", "origin", "https://example.com/a.git");
  assert.deepEqual(rules(await s.check(text)), ["branch.missing"]);
  s.git("config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
  assert.deepEqual(rules(await s.check(text)), []);
  assert.deepEqual(rules(await s.check("Both branches were kept.")), []);
});

test("a link that only shows the pattern, or is for another edition", async (t) => {
  const s = sandbox(t);
  for (const text of [
    "Write it as [x](docs/x.md).",
    "Write it as [name](docs/foo.md).",
    "When working in the enterprise repository, also read [AGENTS-ee.md](AGENTS-ee.md).",
    "Also read [local notes](LOCAL.md) if it exists.",
  ]) assert.deepEqual(rules(await s.check(text, "AGENTS.md")), [], text);
  for (const text of ["Read [the axis notes](docs/axis.md).", "Also read [the notes](LOCAL.md)."])
    assert.deepEqual(rules(await s.check(text, "AGENTS.md")), ["link.broken"], text);
});

test("build output that git ignores beside the file", async (t) => {
  const s = sandbox(t);
  s.write("packages/old/lib/icons/a.png", "x\n");
  s.write("packages/old/src/icons/a.png", "x\n");
  s.write("packages/new/.gitignore", "lib\n");
  commit(s, "Start");
  s.git("rm", "-rq", "packages/old");
  s.git("commit", "-qm", "Remove the old package");
  assert.deepEqual(rules(await s.check("Icons go through `lib/icons/`.", "packages/new/AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("Icons are in `src/icons/`.", "packages/new/AGENTS.md")), ["path.missing"]);
});

test("a folder that a rule tells you to put new files in", async (t) => {
  const s = sandbox(t);
  s.write("tests/fixtures/files/a.txt", "x\n");
  s.write("src/routes.ts", "x\n");
  s.write("keep.txt", "x\n");
  commit(s, "Start");
  s.git("rm", "-rq", "tests", "src");
  s.git("commit", "-qm", "Clear out");
  assert.deepEqual(rules(await s.check("Put file-based fixtures in `tests/fixtures/files/`.", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("Fixtures are in `tests/fixtures/files/`.", "AGENTS.md")), ["path.missing"]);
  assert.deepEqual(rules(await s.check("Add routes to `src/routes.ts`.", "AGENTS.md")), ["path.missing"]);
});

test("a manual page about a handoff skill", async (t) => {
  const s = sandbox(t);
  s.write("CLAUDE.md", "x\n");
  commit(s, "Start");
  s.git("rm", "-q", "CLAUDE.md");
  s.git("commit", "-qm", "Remove");
  const text = "Standing context belongs in `CLAUDE.md`.";
  assert.deepEqual(rules(await s.check(text, "docs/handoff.md")), ["path.missing"]);
  s.write("skills/handoff/SKILL.md", "x\n");
  assert.deepEqual(rules(await s.check(text, "docs/handoff.md")), []);
  assert.deepEqual(rules(await s.check(text, "docs/HANDOFF.md")), ["path.missing"]);
});

test("a new home is named only when the file moved there", async (t) => {
  const s = sandbox(t);
  s.write("lib/types.ts", "x\n");
  s.write("lib/load.ts", "y\n");
  commit(s, "Start");
  s.git("rm", "-q", "lib/types.ts");
  s.write("app/load.ts", "y\n");
  s.git("rm", "-q", "lib/load.ts");
  commit(s, "Move load, remove types");
  s.write("settings/api/types.ts", "z\n");
  commit(s, "Add other types");
  const [types] = await s.check("Shared types are in `lib/types.ts`.");
  assert.doesNotMatch(types.message, /now at/);
  const [load] = await s.check("Loading is in `lib/load.ts`.");
  assert.match(load.message, /now at app\/load\.ts/);
});

test("handoff.md inside a tool, a template or a fixture is not a handoff", () => {
  for (const file of [
    "/r/skills/brainstorm/references/handoff.md",
    "/r/internal/templates/commands/bodies/handoff.md",
    "/r/tests/fixtures/resume/handoff.md",
  ]) assert.equal(docKind(file), null, file);
  for (const file of ["/r/handoff.md", "/r/docs/handoff.md", "/r/skills/HANDOFF.md", "/r/skillset/handoff.md"]) assert.equal(docKind(file), "handoff", file);
});

/** A repo where these files were committed, then deleted. */
function without(t: TestContext, ...files: string[]) {
  const s = sandbox(t);
  s.write("keep.txt", "x\n");
  for (const f of files) s.write(f, "x\n");
  commit(s, "Start");
  s.git("rm", "-q", ...files);
  s.git("commit", "-qm", "Remove");
  return s;
}

test("agent files named together are a convention, not a pointer", async (t) => {
  const s = without(t, "GEMINI.md");
  assert.deepEqual(rules(await s.check("Do not name files (`AGENTS.md` / `CLAUDE.md` / `GEMINI.md`).", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("Claude loads `CLAUDE.md`, Codex `AGENTS.md`, Gemini `GEMINI.md`.", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("The rules are in `GEMINI.md`.", "AGENTS.md")), ["path.missing"]);
  assert.deepEqual(rules(await s.check("Read `AGENTS.md` and `GEMINI.md`.", "AGENTS.md")), ["path.missing"]);
});

test("a file that a rule tells you to put things in", async (t) => {
  const s = without(t, "src/global.d.ts");
  assert.deepEqual(rules(await s.check("Put global types in a dedicated `src/global.ts` or `src/global.d.ts`.", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("Global types are in `src/global.d.ts`.", "AGENTS.md")), ["path.missing"]);
});

test("a path that links to another place on the web", async (t) => {
  const s = without(t, "crates/driver/a.rs");
  assert.deepEqual(rules(await s.check("| [`crates/driver/`](https://github.com/a/b/tree/windows/crates/driver) | On Windows |", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("| `crates/driver/` | On Windows |", "AGENTS.md")), ["path.missing"]);
});

test("a version in an example", async (t) => {
  const s = without(t, "a.txt");
  s.git("tag", "v2.6.0");
  assert.deepEqual(rules(await s.check("Example branches (assuming current version 2.5.0):", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("The current version is 2.5.0.", "AGENTS.md")), ["release.behind"]);
});

test("a command run in a folder that the reader fills in", async (t) => {
  const s = sandbox(t);
  s.write("package.json", "{}");
  assert.deepEqual(rules(await s.check("```sh\ncd <server-dir> && npm install && npm run db:push\n```", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("```sh\ncd $APP && npm run db:push\n```", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("```sh\nnpm install && npm run db:push\n```", "AGENTS.md")), ["script.missing"]);
});

test("an import that each person keeps to themselves", async (t) => {
  const s = sandbox(t);
  s.write(".gitignore", "NOTES.md\n");
  assert.deepEqual(rules(await s.check("@CLAUDE.local.md\n\n@NOTES.md", "CLAUDE.md")), []);
  assert.deepEqual(rules(await s.check("@SHARED.md", "CLAUDE.md")), ["import.missing"]);
});

test("a package named by its address, once vendored", async (t) => {
  const s = without(t, "vendor/github.com/rs/zerolog/log.go", "vendor/tools/log/log.go");
  assert.deepEqual(rules(await s.check("Use `github.com/rs/zerolog` for logging.", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("Logging is in `tools/log`.", "AGENTS.md")), ["path.missing"]);
});

test("a script that the file shows how to add", async (t) => {
  const s = sandbox(t);
  s.write("package.json", "{}");
  const run = "Then run:\n\n```sh\nnpm run test:options\n```";
  assert.deepEqual(rules(await s.check(`Add this:\n\n\`\`\`json\n{ "test:options": "mocha" }\n\`\`\`\n\n${run}`, "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check(run, "AGENTS.md")), ["script.missing"]);
});

test("a file that the reader downloads first", async (t) => {
  const s = without(t, "lib/lib.c");
  const add = "Add `lib/lib.c` to the build.";
  assert.deepEqual(rules(await s.check(`\`\`\`sh\ncurl -fsSL -o lib/lib.c https://example.com/lib.c\n\`\`\`\n\n${add}`, "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check(add, "AGENTS.md")), ["path.missing"]);
});

test("a command for a checkout of another repo", async (t) => {
  const s = sandbox(t);
  s.write("package.json", "{}");
  s.write("Makefile", "build:\n\techo\n");
  assert.deepEqual(rules(await s.check("Work in a checkout of `acme/engine`. The tests are there, and `npm run test-cli` runs them. Then run `make ship`.", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("The tests are here, and `npm run test-cli` runs them. Then run `make ship`.", "AGENTS.md")), ["make.missing", "script.missing"]);
});

test("a handoff about one folder is behind only when that folder moved on", async (t) => {
  const s = sandbox(t);
  const text = "# Notes\n\nUpdated 1 Dec 2026.\n";
  const files = ["formal/HANDOFF.md", "plugins/a/docs/HANDOFF.md", "docs/HANDOFF.md"];
  for (const f of files) s.write(f, text);
  commit(s, "Start");
  for (let i = 0; i < 12; i++) {
    s.write("src/a.txt", `${i}\n`);
    commit(s, `Change ${i}`);
  }
  const behind = async (f: string) => rules(await s.check(text, f));
  assert.deepEqual(await behind("formal/HANDOFF.md"), []);
  assert.deepEqual(await behind("plugins/a/docs/HANDOFF.md"), []);
  assert.deepEqual(await behind("docs/HANDOFF.md"), ["handoff.behind"]);
  for (let i = 0; i < 12; i++) {
    s.write("formal/a.txt", `${i}\n`);
    commit(s, `Prove ${i}`);
  }
  assert.deepEqual(await behind("formal/HANDOFF.md"), ["handoff.behind"]);
});
