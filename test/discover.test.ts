import assert from "node:assert/strict";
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

test("Claude Code rule discovery supports Windows path separators", () => {
  assert.equal(docKind(String.raw`C:\repo\.claude\rules\testing.md`), "instructions");
  assert.equal(docKind(String.raw`C:\repo\.claude\rules\web\forms.md`), "instructions");
  assert.equal(docKind(String.raw`C:\repo\.claude\commands\review.md`), null);
  assert.equal(docKind(String.raw`C:\repo\.claude\rules.md`), null);
  assert.equal(docKind(String.raw`C:\repo\.cursor\rules\a.mdc`), "instructions");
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