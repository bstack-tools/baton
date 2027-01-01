import assert from "node:assert/strict";
import { test } from "node:test";
import { extractClaims, readBlocks } from "../src/parse.ts";
import { parseDate } from "../src/text.ts";

const claims = (text: string) => extractClaims(readBlocks(text)).map((c) => `${c.kind} ${c.meta.repo ? `${c.meta.repo}#` : ""}${c.value}`);

test("numbers and words are not commits", () => {
  assert.deepEqual(claims("Took 1050 of 1234567 units, defaced nothing, see abc1234.ts"), []);
  assert.deepEqual(claims("Fixed in 7426d27 and `91e149e`."), ["commit 7426d27", "commit 91e149e"]);
});

test("a number belongs to the repo named in front of it", () => {
  const text = "See https://github.com/acme/tracker/issues/1.\n\nWaiting on Tracker #1081 and #1086, Unknown #7, and PR #12.";
  assert.deepEqual(claims(text), ["ref tracker#1", "ref tracker#1081", "ref tracker#1086", "ref 12"]);
});

test("branch names stop at punctuation, and nearby words are not branches", () => {
  assert.deepEqual(claims("On branch feat/promise-engine."), ["branch feat/promise-engine"]);
  assert.deepEqual(claims("See the branches/trust section. Name it `feature/...`."), []);
});

test("commands give up the scripts and files they depend on", () => {
  assert.deepEqual(claims("Run `cd web && npm run build && node checks/flows.mjs --fast`."), ["path web", "script build", "path checks/flows.mjs"]);
  assert.deepEqual(claims("Use `npx tsc` and `npm install`."), []);
});

test("hard-wrapped prose is one block, with the right line numbers", () => {
  const [claim] = extractClaims(readBlocks("Intro\n\nThis was\nfixed in\n7426d27 today."));
  assert.equal(claim.line, 5);
  assert.match(claim.sentence, /This was\nfixed in/);
});

test("zones: a closed marker spans headings, an open one covers a section", () => {
  const zones = (text: string) => readBlocks(text).map((b) => b.zone[0]).join("");
  assert.equal(zones("<!-- baton:durable -->\n## A\nx\n## B\ny\n<!-- baton:volatile -->\n## C\nz"), "ddddvv");
  assert.equal(zones("<!-- baton:durable -->\n## A\nx\n## B\ny"), "ddvv");
  assert.equal(zones("Use `<!-- baton:durable -->` for that.\n## B\ny"), "vvv");
});

test("dates that do not exist are not dates", () => {
  assert.equal(parseDate("24 Dec 2026")?.getDate(), 24);
  assert.equal(parseDate("Dec 24, 2026")?.getMonth(), 11);
  assert.equal(parseDate("2026-12-24")?.getFullYear(), 2026);
  assert.equal(parseDate("31 Feb 2026"), null);
  assert.equal(parseDate("12 Runs 2026"), null);
  assert.equal(parseDate("24 Dec"), null);
});

test("dates with ordinal days", () => {
  const dec20 = new Date(2026, 11, 20).getTime();
  for (const text of ["20th Dec 2026", "20th December 2026", "20th of December 2026", "December 20th, 2026", "Dec 20th 2026", "20 Dec 2026", "Dec 20, 2026", "2026-12-20"]) {
    assert.equal(parseDate(text)?.getTime(), dec20, text);
  }
  assert.equal(parseDate("1st Mar 2027")?.getTime(), new Date(2027, 2, 1).getTime());
  assert.equal(parseDate("2nd of March 2027")?.getTime(), new Date(2027, 2, 2).getTime());
  assert.equal(parseDate("March 3rd, 2027")?.getTime(), new Date(2027, 2, 3).getTime());
  for (const text of ["31st Feb 2026", "20th Dec", "the 20th century", "12th Runs 2026", "12 of March 2026", "Fixed 3 of May 2026 bugs"]) assert.equal(parseDate(text), null, text);
});

test("reference link definitions extract paths with exact lines, skipping footnotes and prose", () => {
  const md = [
    "[a]: docs/one.md",
    "  [b]: <docs/two.md> \"Two\"",
    "   [c]: gone.md#setup",
    "   [d]: ./docs/setup",
    "    [code]: docs/four.md",
    "[^1]: docs/foot.md",
    "[Owner]: n/a",
    "[Default]: yes/no",
    "[Note]: important",
    "[Note]: see docs/gone.md for more",
    "`[tick]: docs/tick.md`",
  ].join("\n");
  const found = extractClaims(readBlocks(md)).filter((c) => c.kind === "link");
  assert.deepEqual(
    found.map((c) => [c.line, c.value]),
    [
      [1, "docs/one.md"],
      [2, "docs/two.md"],
      [3, "gone.md#setup"],
      [4, "./docs/setup"],
    ],
  );
});
