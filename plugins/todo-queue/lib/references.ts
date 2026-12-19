// Finds the things a todo refers to (web pages, issue and task keys, threads,
// files) so the card can show them as links the user can open and check.
// Pure functions: the card renders plain fields from `segmentText` and passes
// a details body through `linkifyMarkdown` before BB's Markdown renders it.

/** Turns a key such as `M-12` into a link: `M` to a URL holding `{key}`. */
export interface LinkRule {
  prefix: string;
  template: string;
}

/**
 * Read the "Reference links" setting: one `PREFIX=URL` rule per line (any
 * whitespace separates rules, since a URL holds none). Lines that are not a
 * rule are skipped.
 */
export function parseLinkRules(raw: string): LinkRule[] {
  const rules = new Map<string, LinkRule>();
  for (const entry of raw.split(/\s+/u)) {
    const match = /^([A-Za-z][A-Za-z0-9]{0,11})=(\S*\{key\}\S*)$/u.exec(entry);
    if (match === null) continue;
    const [, prefix = "", template = ""] = match;
    const local = template.startsWith("/") && !template.startsWith("//");
    if (!local && !/^https?:\/\//iu.test(template)) continue;
    rules.set(prefix.toUpperCase(), { prefix: prefix.toUpperCase(), template });
  }
  return [...rules.values()];
}

export type Segment =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string }
  | { kind: "file"; text: string; path: string; line: number | null };

// A path counts as a file only under a root that real machines use, so that
// "and/or" or an app route such as /plugins/x is left alone.
const PATH_ROOTS =
  "Users|home|tmp|var|opt|etc|srv|private|Volumes|mnt|root|usr|data|workspace";
const PATH_BODY = `/(?:${PATH_ROOTS})(?:/[\\w.@+~%=,-]+)+/?`;
const FILE_ROOT = new RegExp(`^/(?:${PATH_ROOTS})/[^\\n]`, "u");
const URL_PATTERN = "https?://[^\\s<>\\[\\]]+";
const THREAD_PATTERN = "\\bthr_[A-Za-z0-9_-]{6,}\\b";
// Not inside a longer path, URL or word.
const PATH_PATTERN = `(?<![\\w/.~:-])${PATH_BODY}(?::\\d+)?`;
const WHOLE_PATH = new RegExp(`^(${PATH_BODY})(?::(\\d+))?$`, "u");

function keyPattern(rules: readonly LinkRule[]): string | null {
  if (rules.length === 0) return null;
  const prefixes = rules
    .map((rule) => rule.prefix)
    .sort((a, b) => b.length - a.length)
    .join("|");
  return `(?<![\\w/-])(?:${prefixes})-\\d+(?![\\w-])`;
}

function keyHref(key: string, rules: readonly LinkRule[]): string | null {
  const prefix = key.slice(0, key.lastIndexOf("-")).toUpperCase();
  const rule = rules.find((candidate) => candidate.prefix === prefix);
  return rule === undefined
    ? null
    : rule.template.replaceAll("{key}", encodeURIComponent(key));
}

/**
 * Split `/a/b.md:12` into the path and the line it points at. A folder (a
 * path that ends in a slash) is not a file: BB previews files only, so a link
 * to it would open nothing.
 */
function parsePath(text: string): { path: string; line: number | null } | null {
  const match = WHOLE_PATH.exec(text);
  if (match === null) return null;
  const [, path = "", line] = match;
  if (path.endsWith("/")) return null;
  return { path, line: line === undefined ? null : Number(line) };
}

/** Sentence punctuation that trails a match belongs to the sentence. */
function splitTrailing(match: string, keep: RegExp): [string, string] {
  const trailing = /[.,;:!?)\]]+$/u.exec(match)?.[0] ?? "";
  if (trailing === "") return [match, ""];
  const head = match.slice(0, match.length - trailing.length);
  // `file.md:12` ends in digits, not punctuation; only strip what is not
  // part of a valid reference.
  return keep.test(match) && !keep.test(head) ? [match, ""] : [head, trailing];
}

/** Break a line of plain text into text and the references found in it. */
export function segmentText(text: string, rules: readonly LinkRule[]): Segment[] {
  const key = keyPattern(rules);
  const pattern = new RegExp(
    [
      `(?<url>${URL_PATTERN})`,
      `(?<thread>${THREAD_PATTERN})`,
      `(?<path>${PATH_PATTERN})`,
      ...(key === null ? [] : [`(?<key>${key})`]),
    ].join("|"),
    "gu",
  );
  const segments: Segment[] = [];
  const pushText = (value: string) => {
    if (value === "") return;
    const last = segments.at(-1);
    if (last?.kind === "text") last.text += value;
    else segments.push({ kind: "text", text: value });
  };
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    pushText(text.slice(cursor, start));
    cursor = start + match[0].length;
    const groups = match.groups ?? {};
    if (groups.url !== undefined) {
      const [href, rest] = splitTrailing(groups.url, /^$/u);
      segments.push({ kind: "link", text: href, href });
      pushText(rest);
    } else if (groups.thread !== undefined) {
      segments.push({
        kind: "link",
        text: groups.thread,
        href: `/threads/${groups.thread}`,
      });
    } else if (groups.path !== undefined) {
      const [raw, rest] = splitTrailing(groups.path, /:\d+$/u);
      const parsed = parsePath(raw);
      if (parsed === null) pushText(groups.path);
      else {
        segments.push({ kind: "file", text: raw, ...parsed });
        pushText(rest);
      }
    } else if (groups.key !== undefined) {
      const href = keyHref(groups.key, rules);
      if (href === null) pushText(groups.key);
      else segments.push({ kind: "link", text: groups.key, href });
    }
  }
  pushText(text.slice(cursor));
  return segments;
}

// A file link's destination is the file's own absolute path, with `#L12` for
// a line. The card opens it on the todo's machine. In a thread BB shows such
// a link as a file link with a file:// address, so both forms are read back.
// If something else takes the click, such as a drag into the composer, it
// still gets the real path.
export function fileHref(path: string, line: number | null): string {
  const encoded = path
    .split("/")
    .map((part) =>
      encodeURIComponent(part).replaceAll("(", "%28").replaceAll(")", "%29"),
    )
    .join("/");
  return `${encoded}${line === null ? "" : `#L${line}`}`;
}

/** The file a link points at, or null when it is not a link to a file. */
export function parseFileHref(
  href: string,
): { path: string; line: number | null } | null {
  const rest = href.startsWith("file:///") ? href.slice("file://".length) : href;
  const [encoded = "", hash = ""] = rest.split("#");
  const line = /^L(\d+)$/u.exec(hash)?.[1];
  let path: string;
  try {
    path = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  // Only a path under a machine root: app routes such as /plugins/x are not files.
  if (!FILE_ROOT.test(path) || path.endsWith("/")) return null;
  return { path, line: line === undefined ? null : Number(line) };
}

/**
 * Rewrite a Markdown body so its references are links: bare keys, thread ids
 * and file paths become links, and a link or inline code that names a file
 * points at that file. Code blocks and existing links are left as written.
 */
export function linkifyMarkdown(source: string, rules: readonly LinkRule[]): string {
  const key = keyPattern(rules);
  const pattern = new RegExp(
    [
      // Left as written: fenced blocks, images, autolinks and bare URLs.
      "(?<fence>^ {0,3}(?<mark>```+|~~~+)[^\\n]*\\n[\\s\\S]*?(?:^ {0,3}\\k<mark>[^\\n]*$|(?![\\s\\S])))",
      "(?<image>!\\[[^\\]\\n]*\\]\\([^)\\n]*\\))",
      "(?<link>\\[(?<label>[^\\]\\n]*)\\]\\((?<dest>[^)\\s]+)(?<title>\\s+\"[^\"\\n]*\")?\\))",
      "(?<code>(?<ticks>`+)(?<body>[^`\\n]+?)\\k<ticks>(?!`))",
      "(?<auto><[^>\\s]+>)",
      `(?<url>${URL_PATTERN})`,
      `(?<thread>${THREAD_PATTERN})`,
      `(?<path>${PATH_PATTERN})`,
      ...(key === null ? [] : [`(?<key>${key})`]),
    ].join("|"),
    "gmu",
  );
  return source.replace(pattern, (...args: unknown[]) => {
    const match = String(args[0]);
    const groups = (args.at(-1) ?? {}) as Record<string, string | undefined>;
    if (groups.link !== undefined) {
      const file = parsePath(groups.dest ?? "");
      return file === null
        ? match
        : `[${groups.label ?? ""}](${fileHref(file.path, file.line)}${groups.title ?? ""})`;
    }
    if (groups.code !== undefined) {
      const file = parsePath((groups.body ?? "").trim());
      return file === null ? match : `[${match}](${fileHref(file.path, file.line)})`;
    }
    if (groups.thread !== undefined) {
      return `[${groups.thread}](/threads/${groups.thread})`;
    }
    if (groups.path !== undefined) {
      const [raw, rest] = splitTrailing(groups.path, /:\d+$/u);
      const file = parsePath(raw);
      return file === null
        ? match
        : `[\`${raw}\`](${fileHref(file.path, file.line)})${rest}`;
    }
    if (groups.key !== undefined) {
      const href = keyHref(groups.key, rules);
      return href === null ? match : `[${groups.key}](${href})`;
    }
    return match;
  });
}
