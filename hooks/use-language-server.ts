import { useEffect, useMemo, useState } from "react";
import { useSettings } from "@get-bb/plugin-sdk/app";
import { LSPClient } from "@codemirror/lsp-client";
import DOMPurify from "dompurify";
import { fileUri } from "@/lib/lsp-navigation";
import { browserLanguageServerUrl, languageServerUrl } from "@/lib/lsp-endpoint";

export interface LanguageServer {
  client: LSPClient;
  languageId: string;
  extensions: string[];
  root: string;
}

export function useLanguageServer(root: string | undefined): LanguageServer | null {
  const { values } = useSettings();
  const { lspEndpoint, lspWorkspaceRoot, lspLanguageId, lspExtensions } = values ?? {};
  const config = useMemo(() => {
    if (!root || lspWorkspaceRoot !== root || typeof lspEndpoint !== "string" ||
        typeof lspLanguageId !== "string" || !lspLanguageId.trim() ||
        typeof lspExtensions !== "string") return null;
    const rootUri = fileUri(root);
    const extensions = lspExtensions.split(",")
      .map((suffix) => suffix.trim().toLowerCase().replace(/^\./, ""))
      .filter(Boolean);
    if (!rootUri || extensions.length === 0) return null;
    const url = languageServerUrl(lspEndpoint);
    if (!url) return null;
    const endpoint = browserLanguageServerUrl(url, window.location.origin);
    return { endpoint, root, rootUri, languageId: lspLanguageId.trim(), extensions };
  }, [root, lspEndpoint, lspWorkspaceRoot, lspLanguageId, lspExtensions]);

  const [connection, setConnection] = useState<{
    config: NonNullable<typeof config>;
    server: LanguageServer;
  } | null>(null);

  useEffect(() => {
    if (!config) return;
    let disposed = false;
    let socket: WebSocket;
    try {
      socket = new WebSocket(config.endpoint);
    } catch {
      return;
    }
    const listeners = new Set<(message: string) => void>();
    const client = new LSPClient({
      rootUri: config.rootUri,
      sanitizeHTML: (html) => DOMPurify.sanitize(html, { FORBID_TAGS: ["img", "style"] }),
    });
    socket.onmessage = ({ data }) => {
      if (typeof data === "string") listeners.forEach((listener) => listener(data));
    };
    socket.onopen = () => {
      client.connect({
        send: (message) => socket.send(message),
        subscribe: (listener) => { listeners.add(listener); },
        unsubscribe: (listener) => { listeners.delete(listener); },
      });
      void client.initializing.then(() => {
        if (!disposed && socket.readyState === WebSocket.OPEN) {
          setConnection({ config, server: { ...config, client } });
        }
      }, () => socket.close());
    };
    socket.onclose = () => {
      if (!disposed) setConnection((current) => current?.config === config ? null : current);
    };
    return () => {
      disposed = true;
      socket.close();
      listeners.clear();
    };
  }, [config]);

  return config && connection?.config === config ? connection.server : null;
}
