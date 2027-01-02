import assert from "node:assert/strict";
import { unlinkSync } from "node:fs";
import { test } from "node:test";
import { rules, sampleRepo, sandbox, type Sandbox } from "./helpers.ts";

test("commits: missing, no longer latest, and hex that is something else", async (t) => {
  const s = sampleRepo(t);
  const first = s.git("rev-list", "--max-parents=0", "HEAD");
  // It may well live in a submodule or an upstream project, so it is only a note.
  assert.deepEqual(rules(await s.check("Fixed in commit 0badc0de1.")), []);
  assert.deepEqual(rules(await s.check("Fixed in commit 0badc0de1.", "HANDOFF.md", true)), ["commit.missing", "date.missing"]);
  assert.deepEqual(rules(await s.check(`The latest commit is \`${first}\`.`)), ["commit.latest"]);
  assert.deepEqual(rules(await s.check(`- **HEAD:** \`${first}\``)), ["commit.latest"]);
  assert.deepEqual(rules(await s.check("Sandbox 0badc0de1 is stopped. SHA-256 `0badc0de1`.")), []);
});

test("commits: described as merged, but only on a side branch", async (t) => {
  const s = sampleRepo(t);
  s.git("switch", "-qc", "side");
  s.git("commit", "-q", "--allow-empty", "-m", "side");
  const sha = s.git("rev-parse", "HEAD");
  s.git("switch", "-q", "main");
  assert.deepEqual(rules(await s.check(`The fix was merged as ${sha}.`)), ["commit.unmerged"]);
  assert.deepEqual(rules(await s.check(`The fix ${sha} is not merged.`)), []);
});

for (const ext of ["c", "h", "cpp", "java", "kt", "rb", "php", "cs"]) {
  test(`paths: report a deleted top-level .${ext} file only`, async (t) => {
    const s = sandbox(t);
    const name = `main.${ext}`;
    const claim = `Edit \`${name}\`.`;
    assert.deepEqual(rules(await s.check(`Edit \`never.${ext}\`.`)), []);
    s.write(`src/${name}`, "nested\n");
    s.git("add", "src");
    s.git("commit", "-qm", "Add nested file");
    assert.deepEqual(rules(await s.check(claim)), []);

    s.git("rm", `src/${name}`);
    s.git("commit", "-qm", "Remove nested file");
    assert.deepEqual(rules(await s.check(claim)), []);

    s.write(name, "root\n");
    s.git("add", name);
    s.git("commit", "-qm", "Add root file");
    assert.deepEqual(rules(await s.check(claim)), []);

    s.git("rm", name);
    s.git("commit", "-qm", "Remove root file");
    assert.deepEqual(rules(await s.check(claim)), ["path.missing"]);
  });
}

test("paths: silent when it never existed, specific when it did", async (t) => {
  const s = sampleRepo(t);
  assert.deepEqual(rules(await s.check("Next is `src/report.ts`, like `their/repo.ts`.")), []);
  const [f] = await s.check("Data is in `web/runs/ninth`.");
  assert.match(f.message, new RegExp(`removed in ${s.main}`));
  assert.deepEqual(rules(await s.check("`web/runs/ninth` no longer exists.")), []);
});

test("paths: names a file's new home", async (t) => {
  const s = sampleRepo(t);
  s.git("mv", "src/load.mjs", "src/engine/load.mjs");
  s.git("commit", "-qm", "Move");
  const [f] = await s.check("Edit `src/load.mjs`.");
  assert.match(f.message, /now at src\/engine\/load\.mjs/);
});

test("commands: scripts and make targets that do not exist", async (t) => {
  const s = sampleRepo(t);
  s.write("Makefile", "build: x\n\techo\nVAR := 1\n");
  assert.deepEqual(rules(await s.check("Run `npm run gone`, `npm run trial` and `npm test`.", "AGENTS.md")), ["script.missing"]);
  assert.deepEqual(rules(await s.check("Run `make build` then `make ship`.", "AGENTS.md")), ["make.missing"]);
  assert.deepEqual(rules(await s.check("```bash\nnpm run gone\n```", "AGENTS.md")), ["script.missing"]);
});

test("commands: discovers .cursorrules when checking scripts", async (t) => {
  const s = sandbox(t);
  s.write("package.json", JSON.stringify({ scripts: { test: "node --test" } }));

  assert.deepEqual(
    rules(await s.check("Run `npm run gone`.", ".cursorrules")),
    ["script.missing"],
  );
});

test("a tree called clean that is not", async (t) => {
  const s = sampleRepo(t);
  assert.deepEqual(rules(await s.check("The working tree is clean.")), []);
  s.write("src/load.mjs", "changed\n");
  assert.deepEqual(rules(await s.check("The working tree is clean.")), ["tree.dirty"]);
  assert.deepEqual(rules(await s.check("The working tree is clean, apart from one file.")), []);
  assert.deepEqual(rules(await s.check("Committing it keeps the tree clean.", "AGENTS.md")), []);
});

test("nothing is committed, says a committed file", async (t) => {
  const s = sandbox(t);
  await s.check("Nothing is committed yet.");
  s.git("add", "-A");
  s.git("commit", "-qm", "x");
  assert.deepEqual(rules(await s.check("Nothing is committed yet.")), ["work.committed"]);
});

test("freshness counts commits, and stops once the newest is named", async (t) => {
  const s = sampleRepo(t);
  await s.check("# Handoff ┬╖ updated 20 Dec 2026");
  s.git("add", "HANDOFF.md");
  s.git("commit", "-qm", "Handoff");
  for (let i = 0; i < 11; i++) s.git("commit", "-q", "--allow-empty", "-m", `change ${i}`);
  const [f] = await s.check("# Handoff ┬╖ updated 20 Dec 2026");
  assert.equal(f.rule, "handoff.behind");
  assert.match(f.message, /^11 commits landed/);
  assert.match(f.detail!, /"change 10"/);
});

test("links, imports, checkboxes and versions", async (t) => {
  const s = sampleRepo(t);
  s.write("PLAN.md", "# X\n");
  assert.deepEqual(rules(await s.check("[a](PLAN.md#x) [b](gone.md) [c](https://x.y/z.md) `[d](nope.md)`")), ["link.broken"]);
  assert.deepEqual(rules(await s.check("@AGENTS.md", "CLAUDE.md")), ["import.missing"]);
  assert.deepEqual(rules(await s.check("- [ ] Ship by 20 Dec 2026\n- [x] Did by 1 Dec 2026\n- [ ] Later, 30 Dec 2026\n- [ ] Added 1 Dec 2026")), ["checkbox.overdue"]);
  s.git("tag", "v1.10.0");
  assert.deepEqual(rules(await s.check("The latest release is v1.9.0. It needs node 24.13.0.")), ["release.behind"]);
  assert.deepEqual(rules(await s.check("The latest release is v1.10.0.")), []);
});

test("headings: finished work under an open heading", async (t) => {
  const s = sampleRepo(t);
  assert.deepEqual(rules(await s.check("## To do\n\n- [x] a\n- **Done.** b")), ["heading.stale"]);
  assert.deepEqual(rules(await s.check("## To do\n\n- [x] a\n- b")), []);
  assert.deepEqual(rules(await s.check("## To do\n\nAll merged except #4.")), []);
});

test("secrets are reported without being repeated", async (t) => {
  const s = sampleRepo(t);
  const token = `ghp_${"a1B2".repeat(9)}`;
  const [f] = await s.check(`Token: ${token}`);
  assert.equal(f.rule, "secret.exposed");
  assert.ok(!f.message.includes(token));
});

test("AGENTS.md and CLAUDE.md that were copies and drifted", async (t) => {
  const s = sampleRepo(t);
  const body = Array.from({ length: 30 }, (_, i) => `- Rule number ${i} says something specific.`);
  s.write("AGENTS.md", body.join("\n"));
  assert.deepEqual(rules(await s.check(["# Claude header line that differs", ...body].join("\n"), "CLAUDE.md")), []);
  assert.deepEqual(rules(await s.check(body.slice(6).join("\n"), "CLAUDE.md")), ["twins.differ"]);
});

test("an ignored line stays quiet", async (t) => {
  const s = sampleRepo(t);
  assert.deepEqual(rules(await s.check("Data is in `web/runs/ninth`. <!-- baton:ignore -->")), []);
  assert.deepEqual(rules(await s.check("<!-- baton:ignore -->\nData is in `web/runs/ninth`.")), []);
});

test("an all-digit sha still counts as naming the newest commit", async (t) => {
  const s = sampleRepo(t);
  let sha = "";
  for (let i = 0; i < 500 && !/^\d{7}$/.test(sha); i++) {
    s.git("commit", "-q", "--amend", "--allow-empty", "-m", `try ${i}`);
    sha = s.git("rev-parse", "HEAD").slice(0, 7);
  }
  assert.match(sha, /^\d{7}$/);
  assert.deepEqual(rules(await s.check(`# Handoff ┬╖ updated 24 Dec 2026\n\nMain is at ${sha}.`, "HANDOFF.md", true)), []);
});

test("noise found on public repos stays quiet", async (t) => {
  const s = sampleRepo(t);
  assert.deepEqual(rules(await s.check("It handles branch creation/push for you.")), []);
  const all = async (text: string) => rules(await s.check(text, "HANDOFF.md", true)).filter((r) => r !== "date.missing");
  assert.deepEqual(await all("It handles branch creation/push for you."), []);
  assert.deepEqual(await all("Work is on branch made-up/thing-2."), ["branch.missing"]);
  assert.deepEqual(rules(await s.check("Work is on branch made-up/thing-2.")), [], "no merge on record, so only a note");
  assert.deepEqual(rules(await s.check("Gate unit tests (97 tests).\n\nParser unit tests (12 tests).")), []);
  assert.deepEqual(rules(await s.check("Parser has 97 unit tests.\n\nParser has 12 slow tests.")), []);
  assert.deepEqual(rules(await s.check("Run `bun run src/cli.ts --help`, or any `npm run p1:*`.")), []);
  assert.deepEqual(rules(await s.check("Run `npm run -w apps/web trial`.")), []);
  assert.deepEqual(rules(await s.check("Run `npm run -w apps/web gone`.")), ["script.missing"]);
});

test("a home path is only judged in a file this person wrote", async (t) => {
  const s = sampleRepo(t);
  // A home folder of its own, so the result does not depend on this machine.
  const [home, before] = [sandbox(t), process.env.HOME];
  t.after(() => { process.env.HOME = before; });
  process.env.HOME = home.root;
  home.write("tools/here.txt", "x\n");
  const text = "The tool is at `~/tools/no-such-entry-here`.";
  assert.deepEqual(rules(await s.check("The tool is at `~/tools/here.txt`.")), []);
  assert.deepEqual(rules(await s.check(text)), ["path.missing"]);
  s.git("add", "HANDOFF.md");
  s.git("commit", "-qm", "Handoff by someone else");
  assert.deepEqual(rules(await s.check(text)), []);
  s.git("config", "user.email", "t@example.com");
  assert.deepEqual(rules(await s.check(text)), ["path.missing"]);
});

test("the words that explain a missing thing may sit just outside its sentence", async (t) => {
  const s = sampleRepo(t);
  const quiet = [
    "It was written by `legacy/old.ts` on one machine. **Both were removed** in May.",
    "| Branch `made-up-thing` | **DOES NOT EXIST**, here or on GitHub. Ask the owner. |",
    "`legacy/old.ts` moved to `src/load.mjs`.",
    "Optional: `RUNS_DIR` (a path, default `./web/runs/ninth`).",
    "Opened PR #53 on branch `fix/made-up`.",
    `Main is at ${s.main}, and there are no unpushed commits.`,
  ];
  const all = async (text: string) => rules(await s.check(text, "HANDOFF.md", true)).filter((r) => r !== "date.missing");
  for (const text of quiet) assert.deepEqual(await all(text), [], text);
  const loud = [
    "It was written by `legacy/old.ts` on one machine. The other script was removed.",
    "| Branch `made-up-thing` | In use. The old one does not exist. |",
  ];
  for (const text of loud) assert.equal((await all(text)).length, 1, text);
});

test("a folder that git ignores may be absent, though it was once committed", async (t) => {
  const s = sandbox(t);
  s.write("dist/index.js", "x\n");
  s.git("add", "-A");
  s.git("commit", "-qm", "Oops");
  s.git("rm", "-rq", "dist");
  s.git("commit", "-qm", "Untrack");
  assert.deepEqual(rules(await s.check("The build goes to `./dist`.")), ["path.missing"]);
  s.write(".gitignore", "dist/\n");
  assert.deepEqual(rules(await s.check("The build goes to `./dist`.")), []);
});

test("a dated file is a record of its day, so being behind is only a note", async (t) => {
  const s = sandbox(t);
  s.write("docs/handoff-2026-12-01.md", "# Handoff, 1 Dec 2026\n");
  s.git("add", "-A");
  s.git("commit", "-qm", "Handoff");
  for (let i = 0; i < 11; i++) s.git("commit", "-q", "--allow-empty", "-m", `change ${i}`);
  const found = await s.check("# Handoff, 1 Dec 2026\n", "docs/handoff-2026-12-01.md", true);
  assert.deepEqual(found.map((f) => `${f.rule} ${f.severity}`), ["handoff.behind note"]);
});

test("local only, after the branch was pushed", async (t) => {
  const s = sampleRepo(t);
  const remote = sandbox(t);
  remote.git("config", "receive.denyCurrentBranch", "ignore");
  s.git("remote", "add", "origin", remote.root);
  s.git("switch", "-qc", "feat/report");
  const says = "Work is on branch `feat/report`, local only.";
  assert.deepEqual(rules(await s.check(says)), []);
  s.git("push", "-q", "origin", "feat/report");
  const [f] = await s.check(says);
  assert.equal(f.rule, "work.pushed");
  assert.match(f.message, /all of it is on the remote/);
  assert.deepEqual(rules(await s.check("`feat/report` is not pushed yet.")), ["work.pushed"]);
  assert.deepEqual(rules(await s.check("`feat/report` exists only on this machine.")), ["work.pushed"]);
  // About something else, or a rule rather than a report.
  assert.deepEqual(rules(await s.check("`feat/report` adds local only settings.")), []);
  assert.deepEqual(rules(await s.check("Keep `feat/report` local only.", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("The trial ran on 15 Dec 2026 on the unpushed branch `feat/report`.")), []);
  // New commits since the push really are only here.
  s.git("commit", "-q", "--allow-empty", "-m", "more");
  assert.deepEqual(rules(await s.check(says)), []);
});

test("links: route groups, line numbers, GitHub pages and placeholders are not broken", async (t) => {
  const s = sampleRepo(t);
  s.write("app/(shop)/page.tsx", "x\n");
  assert.deepEqual(rules(await s.check("See [a](app/(shop)/page.tsx), [b](src/load.mjs:4), [c](src/load.mjs:4-9), [d](src/load.mjs#L4) and [e](<PLAN.md>).")), []);
  assert.deepEqual(rules(await s.check("See [the issue](../../issues/12) and [releases](../../releases/latest).")), []);
  assert.deepEqual(rules(await s.check("Write links as [text](url).", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("See [a](app/(gone)/page.tsx) and [b](src/gone.mjs:4).")), ["link.broken", "link.broken"]);
});

test("imports: only instruction files have them, and a name is not one", async (t) => {
  const s = sandbox(t);
  assert.deepEqual(rules(await s.check("@docs/gone.md", "CLAUDE.md")), ["import.missing"]);
  assert.deepEqual(rules(await s.check("Owner:\n\n@johndoe", "CLAUDE.md")), []);
  assert.deepEqual(rules(await s.check("@docs/gone.md")), []);
});

test("secrets: examples, placeholders and local passwords are not credentials", async (t) => {
  const s = sandbox(t);
  const fake = (start: string, n: number) => start + "aB3dE5gH7jK9mN1pQ2sT4vW6xY8zC0fG".repeat(2).slice(0, n);
  for (const text of [
    "Use AKIAIOSFODNN7EXAMPLE as the key.",
    `Set GITHUB_TOKEN=ghp_${"x".repeat(36)}.`,
    "Local: postgres://postgres:postgres@db:5432/app",
    "The scanner looks for `-----BEGIN PRIVATE KEY-----` in files.",
  ]) assert.deepEqual(rules(await s.check(text)), [], text);
  for (const text of [
    `Set GITHUB_TOKEN=${fake("ghp_", 36)}.`,
    "-----BEGIN RSA PRIVATE KEY-----",
    'KEY="-----BEGIN PRIVATE KEY-----\\nMIIE"',
    `Live: postgres://app:${fake("", 14)}@db.acme.com:5432/app`,
  ]) assert.deepEqual(rules(await s.check(text)), ["secret.exposed"], text.slice(0, 20));
});

test("current branch: where the work is, not where a fix landed", async (t) => {
  const s = sampleRepo(t);
  s.git("branch", "feat/tax");
  assert.deepEqual(rules(await s.check("Currently on branch `feat/tax`.")), ["branch.current"]);
  assert.deepEqual(rules(await s.check("The current branch is `feat/tax`.")), ["branch.current"]);
  assert.deepEqual(rules(await s.check("The fix is now on branch `feat/tax`.")), []);
  assert.deepEqual(rules(await s.check("Stop if you have checked out branch `feat/tax`.")), []);
  assert.deepEqual(rules(await s.check("Never work with branch `feat/tax` checked out. Have the current branch `feat/tax` ready.", "AGENTS.md")), []);
});

test("latest release: this repo's, not a dependency's", async (t) => {
  const s = sampleRepo(t);
  s.git("tag", "v2.0.0");
  assert.deepEqual(rules(await s.check("The latest release is v1.1.0.")), ["release.behind"]);
  assert.deepEqual(rules(await s.check("We use the latest version of Bun (1.1.0).")), []);
});

test("a date in an open box is a deadline only when it says so", async (t) => {
  const s = sandbox(t);
  const overdue = async (item: string) => rules(await s.check(`- [ ] ${item}`)).length === 1;
  for (const item of ["Ship by 20 Dec 2026", "Release (due: 2026-12-20)", "**2026-12-20** Release", "Release ≡ƒôà 2026-12-20", "Found 1 Dec 2026, fix before 20 Dec 2026"]) assert.ok(await overdue(item), item);
  for (const item of ["The scan is slow. Measured 2026-10-07.", "ESLint 10 is out (10.12.0 on 2026-10-06)", "Loose match (reviewer, 2026-10-07; stays medium)", "Ship by 20 Jan 2027"]) assert.ok(!(await overdue(item)), item);
});

test("a date with an ordinal day in an open box", async (t) => {
  const s = sandbox(t);
  assert.deepEqual(rules(await s.check("- [ ] Ship by 20th Dec 2026")), ["checkbox.overdue"]);
  assert.deepEqual(rules(await s.check("- [ ] Ship by 20th Jan 2027")), []);
  assert.deepEqual(rules(await s.check("- [x] Ship by 20th Dec 2026")), []);
});

/** Merge a branch the way GitHub does, then delete it. */
function mergeAndDelete(s: Sandbox, name: string) {
  s.git("switch", "-qc", name);
  s.git("commit", "-q", "--allow-empty", "-m", name);
  s.git("switch", "-q", "main");
  s.git("merge", "-q", "--no-ff", "-m", `Merge pull request #9 from acme/${name}`, name);
  s.git("branch", "-qd", name);
}

test("branches named in notes about finished work are not directions", async (t) => {
  const s = sampleRepo(t);
  for (const name of ["feat/one", "feat/two", "feat/three"]) mergeAndDelete(s, name);
  const found = async (text: string) => rules(await s.check(text));
  assert.deepEqual(await found("The work is on `feat/one`."), ["branch.missing"]);
  assert.deepEqual(await found("- Branch: `feat/one`"), ["branch.missing"]);
  assert.deepEqual(await found("- Γ£à Parser (session 7, `feat/one`)."), []);
  assert.deepEqual(await found("- [x] Parser (session 7, `feat/one`)."), []);
  assert.deepEqual(await found("- **Day 9 update (12 Nov 2026, branch `feat/one`):** 395 tests pass."), []);
  assert.deepEqual(await found("## Branch feat/one (12 Dec; merged into main as 9f910b8)"), []);
  assert.deepEqual(await found("## Parser (`feat/one`)\n\nIt reads tables."), []);
  const log = "## Parser\n\nBranch `feat/one` from main.\n\n## Printer\n\nBranch `feat/two` from main.\n\n## Tax\n\n";
  assert.deepEqual(await found(`${log}Branch \`feat/three\` from main.`), []);
  assert.deepEqual(await found(`${log}Continue on branch \`feat/three\`.`), ["branch.missing"]);
});

test("committing the handoff does not make its latest commit wrong", async (t) => {
  const s = sampleRepo(t);
  const text = `The latest commit is \`${s.git("rev-parse", "HEAD")}\`.`;
  s.write("HANDOFF.md", text);
  s.git("add", "-A");
  s.git("commit", "-qm", "Handoff");
  assert.deepEqual(rules(await s.check(text)), []);
  s.write("src/new.ts", "x\n");
  s.git("add", "-A");
  s.git("commit", "-qm", "More");
  const [f] = await s.check(text);
  assert.match(f.message, /2 commits came after it/);
});

test("a deleted folder is one problem, not twenty", async (t) => {
  const s = sandbox(t);
  const files = ["a", "b", "c", "d", "e"].map((n) => `web/${n}.ts`);
  for (const f of files) s.write(f, "x\n");
  s.git("add", "-A");
  s.git("commit", "-qm", "Start");
  s.git("rm", "-rq", "web");
  s.git("commit", "-qm", "Remove");
  const found = await s.check(files.map((f) => `- \`${f}\``).join("\n"));
  assert.equal(found.length, 1);
  assert.match(found[0].message, /^5 paths named here were removed in \w+ \(.+\): web\/a\.ts \(line 1\), .+ and 2 more on lines 4, 5\.$/);
  assert.equal((await s.check("`web/a.ts` and `web/b.ts`")).length, 2);
});

test("a line written after the change is not drift", async (t) => {
  const s = sampleRepo(t);
  mergeAndDelete(s, "feat/one");
  const text = "The old runs, `web/runs/ninth`, came from the work on `feat/one`.\n";
  assert.deepEqual(rules(await s.check(text)), ["branch.missing", "path.missing"], "not committed, so nobody can tell");
  s.git("add", "-A");
  s.git("commit", "-qm", "Handoff");
  assert.deepEqual(rules(await s.check(text)), [], "whoever wrote it knew");
  assert.deepEqual(rules(await s.check("Continue on branch `feat/one`.")), ["branch.missing"], "still sends you there");
});

test("a line written before the change is drift", async (t) => {
  const s = sandbox(t);
  const text = "Rates are in `src/tax.ts`.\n";
  s.write("src/tax.ts", "x\n");
  s.write("HANDOFF.md", text);
  s.git("add", "-A");
  s.git("commit", "-qm", "Start");
  s.git("rm", "-q", "src/tax.ts");
  s.git("commit", "-qm", "Remove");
  assert.deepEqual(rules(await s.check(text)), ["path.missing"]);
});

test("paths kept out of git, told as history, or said not to be there", async (t) => {
  const s = sampleRepo(t);
  s.write("Makefile", "build: x\n");
  for (const text of [
    "The output in `web/runs/ninth` is generated.",
    "Local-only (do not add to git): `web/runs/ninth`.",
    "This began as a script (`web/runs/ninth`) that saved runs.",
    "`web/runs/ninth` held an identical copy.",
    "There is no `make install` in this repo.",
  ]) assert.deepEqual(rules(await s.check(text, "AGENTS.md")), [], text);
});

test("examples, wishes, files that Bun runs, and the head of a PR", async (t) => {
  const s = sampleRepo(t);
  s.write("Makefile", "build: x\n");
  const first = s.git("rev-list", "--max-parents=0", "HEAD");
  for (const text of [
    "Only the inline form [link](./target.html) works.",
    "A `make bench` target would help, and `npm run bench` could call it.",
    "Run `bun run index.js`.",
    `PR #9: tests pass on HEAD ${first}.`,
    `Compared with production head ${first}.`,
    `Measured at HEAD ${first}.`,
    `HEAD ${first} (14 Jun 2026): 180 unit tests.`,
    "Next: a new transform, `legacy/old.ts`.",
  ]) assert.deepEqual(rules(await s.check(text)), [], text);
});

test("links out of the repo are left alone, and many broken ones are one problem", async (t) => {
  const s = sandbox(t);
  assert.deepEqual(rules(await s.check("Read [the rules](../../STANDARDS.md).", "AGENTS.md")), []);
  const found = await s.check(["a", "b", "c", "d"].map((n) => `- [${n}](docs/${n}.md)`).join("\n"));
  assert.deepEqual(found.map((f) => f.message), ["4 links here go to files that do not exist: docs/a.md (line 1), docs/b.md (line 2), docs/c.md (line 3), and 1 more on line 4."]);
});

test("reference link definitions flag missing files on their line and ignore non-file notes", async (t) => {
  const s = sandbox(t);
  s.write("docs/here.md", "hi\n");

  for (const def of [
    "[g]: docs/gone.md",
    "[g]: gone.md",
    "[g]: <docs/gone.md>",
    "[g]: docs/gone.md \"The guide\"",
    "[g]: docs/gone.md#setup",
    "[g]: gone.md#setup",
    "[g]: ./docs/setup",
    "[g]: docs/missing/",
    "   [g]: docs/gone.md",
  ]) {
    assert.deepEqual(rules(await s.check(def)), ["link.broken"], def);
  }

  for (const safe of [
    "[g]: docs/here.md",
    "[g]: https://example.com/gone.md",
    "[g]: mailto:a@example.com",
    "[g]: #setup",
    "[^1]: docs/gone.md",
    "[Owner]: n/a",
    "[Default]: yes/no",
    "[Owner]: <n/a>",
    "[Status]: pass/fail",
    "[Note]: important",
    "[Note]: see docs/gone.md for more",
    "`[g]: docs/gone.md`",
    "```md\n[g]: docs/gone.md\n```",
    "    [g]: docs/gone.md",
  ]) {
    assert.deepEqual(rules(await s.check(safe)), [], safe);
  }

  const block = await s.check("[a]: docs/one.md\n[b]: docs/here.md\n[c]: docs/three.md");
  assert.deepEqual(
    block.map((f) => [f.rule, f.line]),
    [
      ["link.broken", 1],
      ["link.broken", 3],
    ],
  );

  const mixed = await s.check("See [inline](docs/missing.md) and [ref][g].\n\n[g]: docs/other.md");
  assert.deepEqual(
    mixed.map((f) => [f.rule, f.line]),
    [
      ["link.broken", 1],
      ["link.broken", 3],
    ],
  );
});

test("an empty section, a CMake target, and a commit after the one named", async (t) => {
  const s = sampleRepo(t);
  s.git("remote", "add", "origin", s.root);
  s.git("fetch", "-q", "origin");
  assert.deepEqual(rules(await s.check("## Open questions\n\nNone. Next is the port.")), []);
  // A short id can be all digits, which is not read as a commit.
  const head = s.git("rev-parse", "HEAD");
  assert.deepEqual(rules(await s.check(`The commit after ${head} is not pushed.`)), []);
  assert.deepEqual(rules(await s.check(`Commit ${head} is not pushed.`)), ["work.pushed"]);
  s.write("Makefile", "build: x\n");
  s.write("CMakeLists.txt", "x\n");
  assert.deepEqual(rules(await s.check("Run `make app_tests`.", "AGENTS.md")), []);
});

test("a missing command counts when the file tells you to run it", async (t) => {
  const s = sampleRepo(t);
  s.write("Makefile", "build: x\n");
  const found = async (text: string) => rules(await s.check(text, "AGENTS.md"));
  assert.deepEqual(await found("Run `npm run lint` before you commit."), ["script.missing"]);
  assert.deepEqual(await found("Run `make ship`."), ["make.missing"]);
  assert.deepEqual(await found("It says `npm run lint` exists, which is not true."), []);
  assert.deepEqual(await found("The zip is generated by `make tiles` in **shop-tools**."), []);
  assert.deepEqual(await found("Run `make tiles` in **shop-tools**."), []);
});

test("pnpm and yarn shorthand reports only likely scripts as suspect", async (t) => {
  const s = sandbox(t);
  s.write("package.json", "{}");
  for (const manager of ["pnpm", "yarn"]) {
    for (const name of ["build", "dev", "lint", "format", "typecheck"]) {
      const findings = await s.check("Run `" + manager + " " + name + " --fix` before pushing.");
      assert.deepEqual(findings.map((f) => [f.rule, f.severity]), [["script.missing", "suspect"]]);
    }
    const findings = await s.check("```sh\n" + manager + " lint\n```");
    assert.deepEqual(findings.map((f) => [f.rule, f.severity]), [["script.missing", "suspect"]]);
  }
  for (const manager of ["npm", "pnpm", "yarn"]) {
    const findings = await s.check("Run `" + manager + " run lint`.");
    assert.deepEqual(findings.map((f) => [f.rule, f.severity]), [["script.missing", "stale"]]);
  }
  const paired = await s.check("Run `pnpm lint`.\n\nRun `pnpm run lint`.");
  assert.deepEqual(paired.map((f) => [f.rule, f.severity]), [["script.missing", "stale"]]);
  const other = ["pnpm tsc", "pnpm install", "pnpm lint:css", "yarn add left-pad", "yarn", "npm lint", "bun lint", "pnpm --filter web lint"];
  for (const cmd of other) {
    assert.deepEqual(rules(await s.check("Run `" + cmd + "`.")), [], cmd);
  }
});

test("pnpm and yarn shorthand stays quiet without evidence of a missing script", async (t) => {
  const s = sandbox(t);
  const commands = "Run `pnpm lint` or `yarn lint`.";
  assert.deepEqual(rules(await s.check(commands)), []);
  s.write("package.json", "{}");
  const bin = s.write("node_modules/.bin/lint", "");
  for (const manager of ["pnpm", "yarn"]) {
    assert.deepEqual(rules(await s.check("Run `" + manager + " lint`.")), []);
  }
  unlinkSync(bin);
  s.write("packages/web/package.json", JSON.stringify({ scripts: { lint: "eslint ." } }));
  assert.deepEqual(rules(await s.check(commands)), []);
  s.write("package-lock.json", "{}");
  assert.deepEqual(rules(await s.check(commands)), ["manager.mismatch"]);
});

test("commands: validates Deno tasks", async (t) => {
  const s = sampleRepo(t);

  s.write(
    "deno.json",
    JSON.stringify({
      tasks: {
        lint: "deno lint",
        test: "deno test",
      },
    }),
  );

  assert.deepEqual(
    rules(await s.check("Run `deno task lint` and `deno task test`.", "AGENTS.md")),
    [],
  );

  assert.deepEqual(
    rules(await s.check("Run `deno task missing`.", "AGENTS.md")),
    ["task.missing"],
  );
});

test("commands: reports missing Deno task when deno.json has no tasks", async (t) => {
  const s = sampleRepo(t);

  s.write("deno.json", JSON.stringify({}));

  assert.deepEqual(
    rules(await s.check("Run `deno task lint`.", "AGENTS.md")),
    ["task.missing"],
  );
});

test("commands: accepts object-valued Deno tasks", async (t) => {
  const s = sampleRepo(t);

  s.write(
    "deno.json",
    JSON.stringify({
      tasks: {
        lint: {
          command: "deno lint",
        },
      },
    }),
  );

  assert.deepEqual(
    rules(await s.check("Run `deno task lint`.", "AGENTS.md")),
    [],
  );
});

test("commands: finds tasks in nested deno.json", async (t) => {
  const s = sampleRepo(t);

  s.write(
    "web/deno.json",
    JSON.stringify({
      tasks: {
        lint: "deno lint",
      },
    }),
  );

  assert.deepEqual(
    rules(await s.check("Run `deno task lint`.", "AGENTS.md")),
    [],
  );
});

test("commands: ignores deno.jsonc and malformed deno.json", async (t) => {
  const jsonc = sampleRepo(t);

  jsonc.write(
    "deno.jsonc",
    JSON.stringify({
      tasks: {
        lint: "deno lint",
      },
    }),
  );

  assert.deepEqual(
    rules(await jsonc.check("Run `deno task lint`.", "AGENTS.md")),
    [],
  );

  const malformed = sampleRepo(t);

  malformed.write(
    "deno.json",
    `{
      // Deno configuration with comments
      "tasks": {}
    }`,
  );

  assert.deepEqual(
    rules(await malformed.check("Run `deno task lint`.", "AGENTS.md")),
    [],
  );
});

test("commands: validates Deno tasks only when instructed to run", async (t) => {
  const s = sampleRepo(t);

  s.write("deno.json", JSON.stringify({ tasks: {} }));

  assert.deepEqual(
    rules(await s.check("There is no `deno task lint` command.", "AGENTS.md")),
    [],
  );

  assert.deepEqual(
    rules(await s.check("Running `deno task lint` would help.", "AGENTS.md")),
    [],
  );

  assert.deepEqual(
    rules(await s.check("```sh\ndeno task lint\n```", "AGENTS.md")),
    ["task.missing"],
  );
});

test("commands: package.json scripts also satisfy Deno tasks", async (t) => {
  const s = sampleRepo(t);

  s.write(
    "nested/package.json",
    JSON.stringify({
      scripts: {
        lint: "eslint .",
      },
    }),
  );

  assert.deepEqual(
    rules(await s.check("Run `deno task lint`.", "AGENTS.md")),
    [],
  );
});

test("commands: ignores deno.json when deno.jsonc also exists", async (t) => {
  const s = sampleRepo(t);
  s.write("deno.json", JSON.stringify({ tasks: { build: "deno compile" } }));
  s.write("deno.jsonc", '{ "tasks": { "lint": "deno lint" } }');

  assert.deepEqual(
    rules(await s.check("Run `deno task lint` before pushing.", "AGENTS.md")),
    [],
  );
});