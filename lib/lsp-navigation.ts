export interface SourceLocation {
  path: string;
  line: number;
  column: number;
}

interface LspPosition {
  line: number;
  character: number;
}

type Definition = {
  uri: string;
  range: { start: LspPosition };
} | {
  targetUri: string;
  targetSelectionRange: { start: LspPosition };
};

function isWindowsPath(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) || path.startsWith("\\\\");
}

export function sameSourcePath(root: string, first: string, second: string): boolean {
  return isWindowsPath(root) ? first.toLowerCase() === second.toLowerCase() : first === second;
}

export function fileUri(path: string): string | null {
  const drive = /^[a-z]:[\\/]/i.test(path);
  const unc = path.startsWith("\\\\");
  const normalized = drive ? "/" + path.replaceAll("\\", "/")
    : unc ? path.replaceAll("\\", "/") : path;
  if (!normalized.startsWith("/")) return null;
  const parts = normalized.split("/");
  if (unc) {
    const host = parts[2];
    if (!host || !parts[3]) return null;
    return "file://" + host + "/" + parts.slice(3).map(encodeURIComponent).join("/");
  }
  if (normalized.startsWith("//")) return null;
  return "file://" + parts
    .map((part, index) => drive && index === 1 ? part : encodeURIComponent(part))
    .join("/");
}

export function definitionLocation(root: string, result: Definition): SourceLocation | null {
  const uri = "uri" in result ? result.uri : result.targetUri;
  const start = "range" in result ? result.range.start : result.targetSelectionRange.start;
  const workspace = fileUri(root);
  if (workspace === null) return null;

  try {
    const url = new URL(uri);
    const rootUrl = new URL(workspace);
    if (url.protocol !== "file:" || url.hostname !== rootUrl.hostname || url.search || url.hash) return null;
    if (!Number.isSafeInteger(start.line) || start.line < 0 ||
        !Number.isSafeInteger(start.character) || start.character < 0) return null;
    const base = decodeURIComponent(rootUrl.pathname).replace(/\/$/, "") + "/";
    const target = decodeURIComponent(url.pathname);
    const windows = rootUrl.hostname !== "" || /^\/[a-z]:\//i.test(base);
    if (windows ? !target.toLowerCase().startsWith(base.toLowerCase()) : !target.startsWith(base)) return null;
    const path = target.slice(base.length);
    if (!path || path.includes("\0") || (windows && path.includes("\\")) ||
        path.split("/").some((part) => part === "." || part === ".." || part === "")) return null;
    return { path, line: start.line + 1, column: start.character };
  } catch {
    return null;
  }
}

export type DefinitionResponse = Definition | Definition[] | null;
