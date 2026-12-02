export const LSP_RELAY_ROUTE = "/lsp";
const LSP_RELAY_PATH = "/api/v1/plugins/files-editor/http" + LSP_RELAY_ROUTE;

export function languageServerUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return ["ws:", "wss:"].includes(url.protocol) && !url.username && !url.password && !url.hash
      ? url : null;
  } catch {
    return null;
  }
}

export function isLoopback(url: URL): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export function browserLanguageServerUrl(endpoint: URL, browserOrigin: string): string {
  if (!isLoopback(endpoint)) return endpoint.href;
  const relay = new URL(LSP_RELAY_PATH, browserOrigin);
  relay.protocol = relay.protocol === "https:" ? "wss:" : "ws:";
  return relay.href;
}
