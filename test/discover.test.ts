import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { discover, docKind, inScope } from "../src/discover.ts";
import { checkFiles } from "../src/check.ts";
import { rules, sandbox } from "./helpers.ts";

test("a command that writes handoffs is not a handoff", () => {
  assert.equal(docKind("/r/HANDOFF.md"), "handoff");
  assert.equal(docKind("/r/.claude/work/4/HANDOFF.md"), "handoff");
  assert.equal(docKind("/r/.claude/commands/handoff.md"), null);
  assert.equal(docKind("/r/.claude/skills/handoff/handoff.md"), null);
  assert.equal(docKind("/r/plugin/commands/handoff.md"), null);
  assert.equal(docKind("/r/templates/HANDOFF.md"), null);
  assert.equal(docKind("/r/HANDOFF-template.md"), null);
  assert.equal(docKind("/r/.claude/skills/x/AGENTS.md"), "instructions");
});

test("Copilot instruction files are found, lookalikes are not", () => {
  assert.equal(docKind("/r/.github/instructions/web.instructions.md"), "instructions");
  assert.equal(docKind("/r/.github/instructions/api/rest.instructions.md"), "instructions");
  assert.equal(docKind("/r/.github/instructions/README.md"), null);
  assert.equal(docKind("/r/.github/instructions/web.md"), null);
  assert.equal(docKind("/r/docs/web.instructions.md"), null);
  assert.equal(docKind("/r/.github/web.instructions.md"), null);
  assert.equal(docKind("/r/AGENTS.md"), "instructions");
  assert.equal(docKind("/r/.github/copilot-instructions.md"), "instructions");
  assert.equal(docKind("/r/.cursor/rules/web.mdc"), "instructions");
  assert.equal(docKind("/r/HANDOFF.md"), "handoff");
});

test("a Copilot instruction file is discovered and checked", async (t) => {
  const s = sandbox(t);
  s.write("package.json", JSON.stringify({ scripts: { test: "x" } }));
  const file = s.write(".github/instructions/web.instructions.md", "Run `npm run gone`.\n");
  assert.ok((await discover(s.root)).includes(file));
  const [result] = await checkFiles([file], { online: false });
  assert.deepEqual(rules(result.findings.filter((f) => f.severity !== "note")), ["script.missing"]);
});

test("copies kept as history are out of scope", () => {
  assert.equal(inScope("docs/history/handoff.md"), false);
  assert.equal(inScope("docs/HANDOFF.md"), true);
});

// Issue #18: Claude Code rule-file discovery.
test("Claude Code rules are instructions, and similar non-rule files are skipped", () => {
  const cases: [string, string | null][] = [
    ["/r/.claude/rules/testing.md", "instructions"],
    ["/r/.claude/rules/web/forms.md", "instructions"],
    ["/r/packages/web/.claude/rules/api.md", "instructions"],
    ["/r/rules/testing.md", null],
    ["/r/docs/rules/testing.md", null],
    ["/r/.claude/notes/testing.md", null],
    ["/r/.claude/commands/review.md", null],
    ["/r/.claude/rules.md", null],
    ["/r/.claude/rules/testing.txt", null],
    ["/r/.claude/rules/testing.md.bak", null],
    ["/r/CLAUDE.md", "instructions"],
    ["/r/AGENTS.md", "instructions"],
    ["/r/.cursor/rules/a.mdc", "instructions"],
  ];

  for (const [path, expected] of cases) {
    assert.equal(docKind(path), expected, path);
  }
});

test("discover finds a nested Claude rule and checking it reports a missing script", async (t) => {
  const s = sandbox(t);
  s.write("package.json", JSON.stringify({ scripts: {} }));
  const rule = s.write(".claude/rules/web/testing.md", "Run `npm run gone`.\n");

  const found = await discover(s.root);
  assert.ok(found.includes(rule), "nested Claude rule should be discovered");

  const [result] = await checkFiles([rule], {
    online: false,
    now: new Date(2026, 11, 26),
  });

  assert.equal(result.kind, "instructions");
  assert.deepEqual(rules(result.findings), ["script.missing"]);
});

test("detects .cursorrules files as instructions", () => {
  assert.equal(docKind("/r/.cursorrules"), "instructions");
  assert.equal(docKind("/r/project/.cursorrules"), "instructions");
  assert.equal(docKind("/r/.cursorrules.bak"), null);
  assert.equal(docKind("/r/.cursorrules.md"), null);
  assert.equal(docKind("/r/my.cursorrules"), null);
  assert.equal(docKind("/r/cursorrules"), null);
});

test("discovers root and nested .cursorrules files", async () => {
  const root = await mkdtemp(join(tmpdir(), "baton-discover-"));

  try {
    await mkdir(join(root, "nested"));

    await writeFile(join(root, ".cursorrules"), "Root rules");
    await writeFile(join(root, "nested", ".cursorrules"), "Nested rules");
    await writeFile(join(root, ".cursorrules.bak"), "Backup rules");

    const found = await discover(root);

    assert.deepEqual(found, [
      join(root, ".cursorrules"),
      join(root, "nested", ".cursorrules"),
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
