import type { PluginBrowserBbSdk } from "@get-bb/plugin-sdk/app";

export interface EditorPluginOpener {
  pluginId: string;
  pluginName: string;
  openerId: string;
  title: string;
  /** Lowercase extensions without leading dot, or null when dynamic/wildcard. */
  extensions: readonly string[] | null;
  /** Lowercase exact filenames or wildcard patterns such as ".env.*". */
  filenames: readonly string[];
}

function decodeStringEscapes(inner: string): string {
  return inner.replace(
    /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(["'`\\nrt]))/gu,
    (match, codePoint?: string, hex4?: string, hex2?: string, simple?: string) => {
      if (codePoint !== undefined) {
        const value = Number.parseInt(codePoint, 16);
        return value <= 0x10ffff ? String.fromCodePoint(value) : match;
      }
      if (hex4 !== undefined) return String.fromCharCode(Number.parseInt(hex4, 16));
      if (hex2 !== undefined) return String.fromCharCode(Number.parseInt(hex2, 16));
      if (simple === "n") return "\n";
      if (simple === "r") return "\r";
      if (simple === "t") return "\t";
      return simple ?? match;
    },
  );
}

function unquoteString(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return null;
  const quote = trimmed[0];
  if ((quote !== '"' && quote !== "'" && quote !== "`") || trimmed[trimmed.length - 1] !== quote) {
    return null;
  }
  const inner = trimmed.slice(1, -1);
  if (quote === "`" && inner.includes("${")) return null;
  return decodeStringEscapes(inner);
}

function skipString(source: string, start: number): number {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length) {
    const ch = source[index];
    if (ch === "\\") {
      index += 2;
      continue;
    }
    if (ch === quote) return index + 1;
    index += 1;
  }
  return source.length;
}

function extractBalanced(source: string, openIndex: number, openChar: string, closeChar: string): string | null {
  if (source[openIndex] !== openChar) return null;
  let depth = 0;
  let index = openIndex;
  while (index < source.length) {
    const ch = source[index];
    if (ch === '"' || ch === "'" || ch === "`") {
      index = skipString(source, index);
      continue;
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex, index + 1);
    }
    index += 1;
  }
  return null;
}

function splitTopLevel(content: string, separator = ","): string[] {
  const parts: string[] = [];
  let start = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let index = 0;
  while (index < content.length) {
    const ch = content[index];
    if (ch === '"' || ch === "'" || ch === "`") {
      index = skipString(content, index);
      continue;
    }
    if (ch === "(") paren += 1;
    else if (ch === ")") paren -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket -= 1;
    else if (ch === "{") brace += 1;
    else if (ch === "}") brace -= 1;
    else if (ch === separator && paren === 0 && bracket === 0 && brace === 0) {
      parts.push(content.slice(start, index).trim());
      start = index + 1;
    }
    index += 1;
  }
  const tail = content.slice(start).trim();
  if (tail.length > 0) parts.push(tail);
  return parts;
}

function parseObjectProperties(objectLiteral: string): Map<string, string> {
  const props = new Map<string, string>();
  if (!objectLiteral.startsWith("{") || !objectLiteral.endsWith("}")) return props;
  const inner = objectLiteral.slice(1, -1);
  for (const entry of splitTopLevel(inner)) {
    const colon = findTopLevelColon(entry);
    if (colon === -1) continue;
    const rawKey = entry.slice(0, colon).trim();
    const rawValue = entry.slice(colon + 1).trim();
    const key = unquoteString(rawKey) ?? rawKey;
    if (key.length > 0) props.set(key, rawValue);
  }
  return props;
}

function findTopLevelColon(entry: string): number {
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let index = 0;
  while (index < entry.length) {
    const ch = entry[index];
    if (ch === '"' || ch === "'" || ch === "`") {
      index = skipString(entry, index);
      continue;
    }
    if (ch === "(") paren += 1;
    else if (ch === ")") paren -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket -= 1;
    else if (ch === "{") brace += 1;
    else if (ch === "}") brace -= 1;
    else if (ch === ":" && paren === 0 && bracket === 0 && brace === 0) return index;
    index += 1;
  }
  return -1;
}

function parseStringArrayLiteral(
  source: string,
  raw: string,
  depth: number,
): string[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return null;
  const inner = trimmed.slice(1, -1).trim();
  if (inner === "") return [];
  const values: string[] = [];
  for (const item of splitTopLevel(inner)) {
    if (item.startsWith("...")) {
      const spread = resolveStringList(source, item.slice(3).trim(), depth + 1);
      if (spread === null) return null;
      values.push(...spread);
      continue;
    }
    const unquoted = unquoteString(item);
    if (unquoted === null) return null;
    values.push(unquoted.toLowerCase());
  }
  return values;
}

function findInitializer(source: string, identifier: string): string | null {
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(identifier)) return null;
  const escaped = identifier.replace(/\$/gu, "\\$");
  const pattern = new RegExp(`(?:^|[;,\\s]|\\b(?:var|let|const)\\s+)${escaped}\\s*=\\s*`, "gu");
  for (const match of source.matchAll(pattern)) {
    const valueStart = (match.index ?? 0) + match[0].length;
    const first = source[valueStart];
    if (first === "[") {
      const array = extractBalanced(source, valueStart, "[", "]");
      if (array !== null) return array;
    } else if (first === "{") {
      const obj = extractBalanced(source, valueStart, "{", "}");
      if (obj !== null) return obj;
    } else if (first === '"' || first === "'" || first === "`") {
      const end = skipString(source, valueStart);
      return source.slice(valueStart, end);
    } else {
      const rest = source.slice(valueStart, valueStart + 240);
      const keysMatch = /^Object\.keys\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)/u.exec(rest);
      if (keysMatch) return keysMatch[0];
    }
  }
  return null;
}

function resolveStringValue(source: string, raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const direct = unquoteString(raw);
  if (direct !== null) return direct;
  const init = findInitializer(source, raw.trim());
  return init === null ? null : unquoteString(init);
}

function resolveStringList(source: string, raw: string | undefined, depth = 0): string[] | null {
  if (raw === undefined || depth > 4) return null;
  const trimmed = raw.trim();
  const directArray = parseStringArrayLiteral(source, trimmed, depth);
  if (directArray !== null) return directArray;

  const keysMatch = /^Object\.keys\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)/u.exec(trimmed);
  if (keysMatch) {
    const objInit = findInitializer(source, keysMatch[1]);
    if (objInit !== null && objInit.startsWith("{")) {
      return [...parseObjectProperties(objInit).keys()].map((key) => key.toLowerCase());
    }
    return null;
  }

  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(trimmed)) {
    const init = findInitializer(source, trimmed);
    if (init !== null) return resolveStringList(source, init, depth + 1);
  }

  return null;
}

/**
 * Extract registered `fileOpener` declarations statically from a running
 * plugin's frontend bundle without executing any third-party code.
 */
export function parsePluginFileOpeners(
  pluginId: string,
  pluginName: string,
  bundleSource: string,
): EditorPluginOpener[] {
  const results: EditorPluginOpener[] = [];
  const seen = new Set<string>();

  const objectLiterals: string[] = [];

  for (const match of bundleSource.matchAll(/\.fileOpener\(\s*\{/gu)) {
    const braceStart = (match.index ?? 0) + match[0].length - 1;
    const literal = extractBalanced(bundleSource, braceStart, "{", "}");
    if (literal !== null) objectLiterals.push(literal);
  }

  const nextTokenMatch = /(?:^|[;,\s]|(?:var|let|const)\s+)([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*["'`]@bb\/fileOpener["'`]/gu.exec(
    bundleSource,
  );
  if (nextTokenMatch) {
    const tokenName = nextTokenMatch[1].replace(/\$/gu, "\\$");
    const regPattern = new RegExp(`\\.register\\(\\s*${tokenName}\\s*,\\s*\\{`, "gu");
    for (const match of bundleSource.matchAll(regPattern)) {
      const braceStart = (match.index ?? 0) + match[0].length - 1;
      const literal = extractBalanced(bundleSource, braceStart, "{", "}");
      if (literal !== null) objectLiterals.push(literal);
    }
  }

  for (const literal of objectLiterals) {
    const props = parseObjectProperties(literal);
    const openerId = resolveStringValue(bundleSource, props.get("id"));
    if (openerId === null || openerId.length === 0) continue;

    const title = resolveStringValue(bundleSource, props.get("title")) ?? pluginName;
    const rawExtensions = props.get("extensions");
    const rawFilenames = props.get("experimental_filenames") ?? props.get("filenames");

    const extensions = resolveStringList(bundleSource, rawExtensions);
    const filenames = resolveStringList(bundleSource, rawFilenames) ?? [];

    // BB convention: empty extensions and no filenames registers a hidden opener
    // that is never offered in "Open with" menus.
    if (extensions !== null && extensions.length === 0 && filenames.length === 0) {
      continue;
    }

    const dedupeKey = `${pluginId}/${openerId}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    results.push({
      pluginId,
      pluginName,
      openerId,
      title,
      extensions,
      filenames,
    });
  }

  return results;
}

export function matchFileNamePattern(fileName: string, pattern: string): boolean {
  const lowerName = fileName.toLowerCase();
  const lowerPattern = pattern.toLowerCase();
  if (!lowerPattern.includes("*")) return lowerName === lowerPattern;
  const escaped = lowerPattern
    .split("*")
    .map((segment) => segment.replace(/[.+?^${}()|[\]\\]/gu, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}$`, "u").test(lowerName);
}

export function fileExtensionOf(fileName: string): string | null {
  const base = fileName.slice(Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\")) + 1);
  if (base.startsWith(".") && !base.slice(1).includes(".")) return null;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return null;
  return base.slice(dot + 1).toLowerCase();
}

export function editorOpenerKey(
  opener: Pick<EditorPluginOpener, "pluginId" | "openerId">,
): string {
  return `${opener.pluginId}/${opener.openerId}`;
}

export function matchingEditorPlugins(
  openers: readonly EditorPluginOpener[],
  fileName: string,
): EditorPluginOpener[] {
  const base = fileName.slice(Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\")) + 1);
  const byName = openers.filter((opener) =>
    opener.filenames.some((pattern) => matchFileNamePattern(base, pattern)),
  );
  if (byName.length > 0) return byName;

  const ext = fileExtensionOf(base);
  return openers.filter((opener) => {
    if (opener.extensions === null) return true;
    return ext !== null && opener.extensions.includes(ext);
  });
}

/**
 * Pick the default editor for a file: use the user's configured editor key when
 * it supports this file, otherwise fall back to the first matching editor.
 */
export function resolveDefaultEditor(
  openers: readonly EditorPluginOpener[],
  fileName: string,
  configuredKey?: string | null,
): EditorPluginOpener | null {
  const matching = matchingEditorPlugins(openers, fileName);
  if (matching.length === 0) return null;
  const trimmed = configuredKey?.trim() ?? "";
  if (trimmed.length > 0) {
    const preferred = matching.find((opener) => editorOpenerKey(opener) === trimmed);
    if (preferred !== undefined) return preferred;
  }
  return matching[0];
}

const bundleCache = new Map<string, EditorPluginOpener[]>();

export function clearEditorPluginCacheForTests(): void {
  bundleCache.clear();
}

export async function discoverRunningEditorPlugins(
  sdk: Pick<PluginBrowserBbSdk, "plugins">,
  selfPluginId: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<EditorPluginOpener[]> {
  const { plugins } = await sdk.plugins.list();
  const candidates = plugins.filter(
    (plugin) =>
      plugin.id !== selfPluginId &&
      plugin.enabled &&
      plugin.status === "running" &&
      plugin.app.hasApp &&
      plugin.app.bundle !== null &&
      plugin.app.bundle.compatible,
  );

  const discovered = await Promise.all(
    candidates.map(async (plugin) => {
      const bundle = plugin.app.bundle!;
      const cacheKey = `${plugin.id}:${bundle.hash}`;
      const cached = bundleCache.get(cacheKey);
      if (cached !== undefined) return cached;
      try {
        const response = await fetchImpl(bundle.jsUrl);
        if (!response.ok) return [];
        const source = await response.text();
        const parsed = parsePluginFileOpeners(plugin.id, plugin.name ?? plugin.id, source);
        bundleCache.set(cacheKey, parsed);
        return parsed;
      } catch {
        return [];
      }
    }),
  );

  return discovered.flat().sort((a, b) => a.title.localeCompare(b.title));
}
