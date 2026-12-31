import assert from "node:assert/strict";
import { test } from "node:test";
import { checkFiles } from "../src/check.ts";
import { discover, docKind, inScope } from "../src/discover.ts";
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
  // Windows paths arrive with backslashes (join in discover).
  assert.equal(docKind(String.raw`C:\r\.github\instructions\web.instructions.md`), "instructions");
  assert.equal(docKind(String.raw`C:\r\.github\instructions\api\rest.instructions.md`), "instructions");
  assert.equal(docKind(String.raw`C:\r\.github\web.instructions.md`), null);
  assert.equal(docKind(String.raw`C:\r\.cursor\rules\web.mdc`), "instructions");
  assert.equal(docKind(String.raw`C:\r\.claude\commands\handoff.md`), null);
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
