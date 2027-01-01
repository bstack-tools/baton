import assert from "node:assert/strict";
import { test } from "node:test";
import { rules, sandbox } from "./helpers.ts";

test("uv run: a removed script is flagged, but programs and other uv commands are not", async (t) => {
  const s = sandbox(t);
  s.write("scripts/seed.py", "x\n");
  s.write("scripts/here.py", "x\n");
  s.git("add", "-A");
  s.git("commit", "-qm", "Start");
  s.git("rm", "-q", "scripts/seed.py");
  s.git("commit", "-qm", "Remove the seed script");
  const found = async (text: string) => rules(await s.check(text, "AGENTS.md"));
  assert.deepEqual(await found("Run `uv run scripts/seed.py` first."), ["path.missing"]);
  assert.deepEqual(await found("Run `uv run python scripts/seed.py` first."), ["path.missing"]);
  assert.deepEqual(await found("Run `uv run python3 scripts/seed.py` first."), ["path.missing"]);
  assert.deepEqual(await found("Run `uv run scripts/seed.py --fast` first."), ["path.missing"]);
  assert.deepEqual(await found("Run `uv run scripts/here.py`."), []);
  assert.deepEqual(await found("Run `uv run scripts/never.py`."), []);
  assert.deepEqual(await found("Run `uv run pytest`, `uv run pytest scripts/seed.py` and `uv run python -m app`."), []);
  assert.deepEqual(await found("Run `uv sync` and `uv pip install scripts/seed.py`."), []);
  assert.deepEqual(await found("```sh\nuv run scripts/seed.py\n```"), ["path.missing"]);
  assert.deepEqual(await found("```\nuv run scripts/seed.py --fast\n```"), ["path.missing"]);
  assert.deepEqual(await found("Run `python scripts/seed.py`."), ["path.missing"]);
});
