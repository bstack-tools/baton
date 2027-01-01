import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorsIn, slug } from "../src/headings.ts";
import { rules, sandbox } from "./helpers.ts";

const FENCE = "```";

test("slug: a heading is named the way GitHub names it", () => {
  for (const [heading, name] of [
    ["Deploy", "deploy"],
    ["How to deploy?", "how-to-deploy"],
    ["What's new, really", "whats-new-really"],
    ["Build & deploy", "build--deploy"],
    ["snake_case and kebab-case", "snake_case-and-kebab-case"],
    ["Version 2.0", "version-20"],
    ["Run `npm test`", "run-npm-test"],
    ["See [the docs](https://example.com/a)", "see-the-docs"],
    ["See [the docs][1]", "see-the-docs"],
    ["**Bold** move", "bold-move"],
    ["_Italic_ and __bold__", "italic-and-bold"],
    ["`__init__` and \\_private\\_", "__init__-and-_private_"],
    ["`<h2>` tags", "h2-tags"],
    ["Café au lait", "café-au-lait"],
    ["日本語 ガイド", "日本語-ガイド"],
    ["🚀 Deploy", "-deploy"],
    ["⚙️ Settings", "-settings"],
    ["Q&amp;A", "qa"],
    ["When a < b and c > d", "when-a--b-and-c--d"],
  ]) assert.equal(slug(heading), name, heading);
});

test("anchors: repeated headings are numbered", () => {
  assert.deepEqual([...anchorsIn("# Setup\n## Setup\n## Setup 1\n## Setup")!], ["setup", "setup-1", "setup-1-1", "setup-2"]);
});

test("links: a heading that is not in the file is flagged", async (t) => {
  const s = sandbox(t);
  for (const [text, link] of [
    ["# Guide\n", "deploy"],
    ["", "deploy"],
    [`# Guide\n\n${FENCE}sh\n# Deploy\n${FENCE}\n`, "deploy"],
    [`# Guide\n\n~~~\n${FENCE}\n# Deploy\n~~~\n`, "deploy"],
    ["# Guide\n\n    # Deploy\n", "deploy"],
    ["# Guide\n\n<!--\n## Deploy\n-->\n", "deploy"],
    ["# Guide\n\nDeploy\n", "deploy"],
    ["# Guide\n\nDeploy\n\n---\n", "deploy"],
    ["# Guide\n\n#Deploy\n", "deploy"],
    ["## Setup\n", "setup-1"],
    ["## Build & deploy\n", "build-deploy"],
    ["# Guide\n\nWrite `<h2>` or `<a name=\"x\">`.\n", "deploy"],
  ]) {
    s.write("docs/guide.md", text);
    const found = await s.check(`See [how to deploy](docs/guide.md#${link}).`);
    assert.deepEqual(found.map((f) => [f.rule, f.severity]), [["link.heading", "suspect"]], text);
    assert.match(found[0].message, new RegExp(`docs/guide\\.md.*#${link}`));
  }
  s.write("docs/guide.md", "# Guide\n");
  assert.deepEqual(rules(await s.check("See [it][1].\n\n[1]: docs/guide.md#deploy")), ["link.heading"]);
});

test("links: a heading that is in the file is left alone", async (t) => {
  const s = sandbox(t);
  for (const [text, ...names] of [
    ["## Deploy\n", "deploy", "Deploy"],
    ["## Deploy ##\n", "deploy"],
    ["   ## Deploy\n", "deploy"],
    ["## Deploy\r\n\r\nText\r\n", "deploy"],
    ["Deploy\n======\n", "deploy"],
    ["Deploy\n------\n", "deploy"],
    ["## How to deploy?\n", "how-to-deploy"],
    ["## What's new, really\n", "whats-new-really"],
    ["## Build & deploy\n", "build--deploy"],
    ["## snake_case and kebab-case\n", "snake_case-and-kebab-case"],
    ["## Version 2.0\n", "version-20"],
    ["## Run `npm test`\n", "run-npm-test"],
    ["## See [the docs](https://example.com/a)\n", "see-the-docs"],
    ["## **Bold** move\n", "bold-move"],
    ["## Café au lait\n", "café-au-lait", "caf%C3%A9-au-lait"],
    ["## Setup\n\n## Setup\n", "setup", "setup-1"],
    ["> ## Deploy\n", "deploy"],
    ["1. First\n\n    ## Deploy\n", "deploy"],
    // None of these opens a code block that hides the heading.
    [`${FENCE}one line${FENCE}\n\n## Deploy\n`, "deploy"],
    [`Text\n\n    ${FENCE}\n\n## Deploy\n`, "deploy"],
    [`${FENCE}${FENCE}\n${FENCE}\n${FENCE}${FENCE}\n\n## Deploy\n`, "deploy"],
    ["<!-- note -->\n\n## Deploy\n", "deploy"],
    ["Text\n\n---\nDeploy\n---\n", "deploy"],
    ["---\ntitle: x\n---\n\n## Deploy\n", "deploy"],
    ["## Deploy\n", "user-content-deploy"],
  ]) {
    s.write("docs/guide.md", text);
    for (const name of names) assert.deepEqual(rules(await s.check(`See [it](docs/guide.md#${name}).`)), [], `${text} #${name}`);
  }
});

test("links: no opinion on a heading when the file can name its own places", async (t) => {
  const s = sandbox(t);
  for (const text of [
    "<h2>Deploy</h2>\n", "<H2 align=\"center\">Deploy</H2>\n", "<a id=\"ship\"></a>\n", "<a name='ship'></a>\n",
    "<div\n  class=\"x\"\n  id=\"ship\">\n</div>\n", "## Ship it {#ship}\n",
    `${FENCE}\nnever closed\n`, `- ${FENCE}\n  a\n\nText\n\n## Ship\n\n${FENCE}\nb\n${FENCE}\n${FENCE}\n`,
    "## ![logo](a.png) Ship\n", "## <img src=\"a.png\"> Ship\n",
  ]) {
    s.write("docs/guide.md", `# Guide\n\n${text}`);
    assert.deepEqual(rules(await s.check("See [it](docs/guide.md#ship).")), [], text);
  }
});

test("links: no opinion on a heading when the file includes another one", async (t) => {
  const s = sandbox(t);
  const found = async (text: string) => {
    s.write("docs/guide.md", `# Guide\n\n${text}`);
    return rules(await s.check("See [it](docs/guide.md#deploy)."));
  };
  for (const text of [
    "<!--@include: ./deploy.md-->\n", "<!-- @include: ./deploy.md{3,} -->\n", "- Step\n\n  <!--@include: ./deploy.md-->\n",
    "--8<-- \"deploy.md\"\n", "--8<--\ndeploy.md\n--8<--\n", "!!! note\n\n    --8<-- \"deploy.md\"\n",
  ]) assert.deepEqual(await found(text), [], text);
  // Shown as an example, or put inside a code block, it adds no heading.
  for (const text of [
    "Write `<!--@include: ./deploy.md-->` or `--8<-- \"deploy.md\"`.\n", `${FENCE}\n--8<-- "deploy.sh"\n${FENCE}\n`, "<!-- include the rest later -->\n",
  ]) assert.deepEqual(await found(text), ["link.heading"], text);
});

test("links: lines, other files and missing files are not about headings", async (t) => {
  const s = sandbox(t);
  s.write("docs/guide.md", "# Guide\n");
  s.write("src/a.ts", "x\n");
  s.write("docs/page.html", "x\n");
  for (const to of ["docs/guide.md#L12", "docs/guide.md#L12-L20", "docs/guide.md?plain=1#L12C3-L20C5", "docs/guide.md#", "docs/guide.md#top", "docs/guide.md", "src/a.ts#deploy", "docs/page.html#deploy"])
    assert.deepEqual(rules(await s.check(`See [it](${to}).`)), [], to);
  assert.deepEqual(rules(await s.check("See [it](docs/gone.md#deploy).")), ["link.broken"]);
});

test("links: many missing headings are one finding", async (t) => {
  const s = sandbox(t);
  s.write("docs/guide.md", "# Guide\n");
  const found = await s.check(["a", "b", "c", "d"].map((h) => `- [it](docs/guide.md#${h})`).join("\n"));
  assert.deepEqual(rules(found), ["link.heading"]);
  assert.match(found[0].message, /^4 links/);
});
