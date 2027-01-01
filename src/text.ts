/** Small text helpers shared by the parser and the checks. */

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const DATE = /\b(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})(?:(?:st|nd|rd|th)(?:\s+of)?)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})|([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}))\b/;

/**
 * The first full date in a string, as local midnight. A date without a year is
 * ignored: guessing the year is how a checker starts inventing overdue tasks.
 */
export function parseDate(text: string): Date | null {
  const m = DATE.exec(text);
  if (!m) return null;
  let y: number, mo: number, d: number;
  if (m[1]) [y, mo, d] = [+m[1], +m[2] - 1, +m[3]];
  else if (m[4]) [y, mo, d] = [+m[6], MONTHS.indexOf(m[5].slice(0, 3).toLowerCase()), +m[4]];
  else [y, mo, d] = [+m[9], MONTHS.indexOf(m[7].slice(0, 3).toLowerCase()), +m[8]];
  const date = new Date(y, mo, d);
  // Rejects month -1, 31 Feb and the like, which Date would silently roll over.
  return mo >= 0 && date.getMonth() === mo && date.getDate() === d ? date : null;
}

const DEADLINE = /\b(?:by|due|before|deadline|no later than|target|eta)\b(?:\s+(?:on|date|is))?[\s:*_(–—-]*$|[📅🗓⏰]\ufe0f?\s*$/iu;

/** A date that something is due. "Measured 7 Oct 2026" is only when it was written. */
export function parseDeadline(text: string): Date | null {
  for (const m of text.matchAll(new RegExp(DATE, "g"))) {
    const lead = text.slice(0, m.index);
    if (!/[\p{L}\p{N}]/u.test(lead) || DEADLINE.test(lead)) return parseDate(m[0]);
  }
  return null;
}

export function formatDate(date: Date): string {
  const month = MONTHS[date.getMonth()];
  return `${date.getDate()} ${month[0].toUpperCase()}${month.slice(1)} ${date.getFullYear()}`;
}

/** Where a pattern matches in the last text asked about, which is usually the next one too. */
function finder(pattern: RegExp): (text: string) => number[] {
  let last = "";
  let found: number[] = [];
  return (text) => {
    if (text !== last) [last, found] = [text, Array.from(text.matchAll(pattern), (m) => m.index)];
    return found;
  };
}

/** How many of these sorted positions come before an index. */
function before(positions: number[], index: number): number {
  let [low, high] = [0, positions.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (positions[middle] < index) low = middle + 1;
    else high = middle;
  }
  return low;
}

const stops = finder(/[.;!?](?=[\s*)"”]|$)|\|/g);
const newlines = finder(/\n/g);

/** The bounds of the sentence around an index. Table cells also end one. */
export function sentenceAt(text: string, index: number): [number, number] {
  const at = stops(text);
  const n = before(at, index);
  return [n ? at[n - 1] + 1 : 0, n < at.length ? at[n] + 1 : text.length];
}

/** The line an index falls on, for a block that spans several. */
export const lineOf = (block: { text: string; line: number }, index: number) => block.line + before(newlines(block.text), index);

/** Blank out inline code, keeping every index the same. */
export const withoutCode = (text: string) => text.replace(/`[^`]*`/g, (s) => " ".repeat(s.length));

/** The sentence says the thing is gone, so its absence is not news. */
export const GONE =
  /\b(?:delet\w*|remov\w*|gone|dropp\w*|retired|no longer|renam\w*|replaced|formerly|used to|cleaned up|discarded|not (?:on|in) (?:main|the repo)|held back|moved (?:to|into|under)|do(?:es)? not exist|doesn'?t exist|don'?t exist)\b/i;

/** The sentence is about something still to be made. */
export const FUTURE =
  /\b(?:creat\w*|new|will|should|would|could|propos\w*|planned|not yet|to be|suggest\w*|if)\b/i;

export const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}${/(?:ch|sh|s|x)$/.test(word) ? "es" : "s"}`}`;
