/** Which `#names` a Markdown file has, worked out the way GitHub does it. */

/** Text in backticks, one or more on each side. */
const CODE = /(?<!`)(`+)(?!`)(.*?[^`])\1(?!`)/g;
const LIST_MARK = /^\s*(?:[-*+]|\d{1,9}[.)])\s+/;
/** An HTML heading, or a tag that can be linked to. Attributes may be on lines of their own. */
const HTML_TARGET = /<h[1-6]\b|<[a-z][^<>]*\s(?:id|name)\s*=/i;

/** A line that puts another file here, in VitePress and in MkDocs. */
const INCLUDE = /<!--\s*@include:|--8<--/;

/** An invisible mark inside some emoji, which a link may leave out. Accents can be typed in two ways. */
export const sameName = (s: string) => s.normalize("NFC").replace(/[\ufe0f\u200d]/g, "").toLowerCase();

/** "Build & deploy" is build--deploy: each space becomes a hyphen, even around what was taken out. */
export function slug(heading: string): string {
  // Markup characters inside code, or after a backslash, are text. Keep them out of reach.
  const kept: string[] = [];
  const keep = (s: string) => `\ue000${kept.push(s) - 1}\ue001`;
  const text = heading
    .replace(CODE, (_, _ticks, code: string) => keep(code))
    .replace(/\\([!-/:-@[-`{-~])/g, (_, c: string) => keep(c))
    .replace(/\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, "$1")
    .replace(/&#?\w+;/g, "")
    .replace(/(?<![\p{L}\p{N}_])(_{1,3})(?![\s_])(.+?)(?<![\s_])\1(?![\p{L}\p{N}_])/gu, "$2")
    .replace(/\ue000(\d+)\ue001/g, (_, i: string) => kept[Number(i)]);
  return sameName(text.trim())
    .replace(/[^\p{L}\p{M}\p{Nd}\p{Pc}\- ]/gu, "")
    .replaceAll(" ", "-");
}

/** Null when the file can hold names that this cannot see, so that nothing is said about them. */
export function anchorsIn(source: string): Set<string> | null {
  const names = new Set<string>();
  const add = (heading: string) => {
    const name = slug(heading);
    let free = name;
    for (let n = 1; names.has(free); n++) free = `${name}-${n}`;
    names.add(free);
  };
  let fence = "";
  let inside = false; // the code block is in a quote or a list item, and ends with it
  let unsure = false;
  let comment = false;
  let list = false;
  let paragraph: string[] = [];
  const html: string[] = [];

  for (const raw of source.replace(/^---\r?\n[^]*?\n---[ \t]*(?=\r?\n|$)/, "").split(/\r?\n/)) {
    // A heading in a quote or a list item has a name too.
    const quoted = raw.replace(/^(?: {0,3}> ?)+/, "");
    const marked: boolean = !fence && !comment && LIST_MARK.test(quoted);
    const line: string = marked ? quoted.replace(LIST_MARK, "") : quoted;
    const text: string = line.trim();
    if (marked) list = true;
    else if (/^\S/.test(line) && !paragraph.length && !fence) list = false;
    // Four spaces make a code block, except in a list, where the text is indented as well.
    const indented = !list && /^(?: {4}|\t| {1,3}\t)/.test(line);

    if (fence) {
      if (inside && /^[^\s>]/.test(raw)) unsure = true;
      if (!indented && /^(`+|~+)$/.test(text) && text.startsWith(fence)) fence = "";
      continue;
    }
    if (INCLUDE.test(line.replace(CODE, ""))) unsure = true;
    if (comment || (!indented && text.startsWith("<!--"))) {
      comment = !text.includes("-->");
      paragraph = [];
      continue;
    }
    if (!text) {
      paragraph = [];
      continue;
    }
    if (indented && !paragraph.length) continue;
    const opens = indented ? null : /^(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(text);
    if (opens) {
      fence = opens[1] ?? opens[2];
      inside = /^\s*>/.test(raw) || (list && /^\s/.test(raw)) || marked;
      paragraph = [];
      continue;
    }
    html.push(line.replace(CODE, ""));
    const heading = indented ? null : /^#{1,6}(?:[ \t]+(.*?))?(?:[ \t]+#+)?$/.exec(text);
    if (heading) {
      // A picture or a tag in a heading may leave a space behind, or not.
      if (/!\[|<[a-z/!]/i.test(heading[1]?.replace(CODE, "") ?? "")) unsure = true;
      add(heading[1] ?? "");
      // Some sites let a heading choose its name: "## Deploy {#ship}".
      const own = /\{[^{}]*#([\w-]+)[^{}]*\}$/.exec(text);
      if (own) names.add(sameName(own[1]));
      paragraph = [];
    } else if (paragraph.length && !indented && !marked && /^(?:=+|-+)$/.test(text)) {
      add(paragraph.join(" "));
      paragraph = [];
    } else if (/^([-*_])(?:\s*\1){2,}$/.test(text)) {
      paragraph = [];
    } else {
      if (marked) paragraph = [];
      paragraph.push(text);
    }
  }
  return unsure || fence || comment || HTML_TARGET.test(html.join("\n")) ? null : names;
}
