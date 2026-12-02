import { useEffect, useMemo, useState } from "react";
import { useSettings } from "@get-bb/plugin-sdk/app";
import { LSPClient } from "@codemirror/lsp-client";
import DOMPurify from "dompurify";
import { fileUri } from "@/lib/lsp-navigation";
import { browserLanguageServerUrl, isLoopback, languageServerUrl } from "@/lib/lsp-endpoint";

export interface LanguageServer {
  client: LSPClient;
  languageId: string;
  extensions: string[];
  root: string;
}

export interface LanguageServerWorkspace {
  root: string;
  hostId: string;
  isLocal: boolean;
}

type Status = "connecting" | "connected" | "offline";

export function useLanguageServer(workspace: LanguageServerWorkspace | undefined) {
  const { root, hostId, isLocal } = workspace ?? {};
  const { values } = useSettings();
  const { lspEndpoint, lspWorkspaceRoot, lspWorkspaceHostId, lspLanguageId, lspExtensions } = values ?? {};
  const config = useMemo(() => {
    if (!root || !hostId || typeof lspWorkspaceRoot !== "string" ||
        typeof lspEndpoint !== "string" || typeof lspLanguageId !== "string" ||
        !lspLanguageId.trim() || typeof lspExtensions !== "string") return null;

    const rootUri = fileUri(root);
    const configuredRoot = fileUri(lspWorkspaceRoot.trim());
    if (!rootUri || !configuredRoot ||
        rootUri.replace(/\/+$/, "") !== configuredRoot.replace(/\/+$/, "")) return null;

    const url = languageServerUrl(lspEndpoint);
    if (!url) return null;
    const configuredHost = typeof lspWorkspaceHostId === "string" ? lspWorkspaceHostId.trim() : "";
    // The relay runs on the BB server. A direct endpoint always needs an
    // explicit host, since unrelated hosts can have the same checkout path.
    if (configuredHost && configuredHost !== hostId) return null;
    if (isLoopback(url) ? !isLocal : !configuredHost) return null;

    const extensions = lspExtensions.split(",")
      .map((suffix) => suffix.trim().toLowerCase().replace(/^\./, ""))
      .filter(Boolean);
    if (extensions.length === 0) return null;
    const endpoint = browserLanguageServerUrl(url, window.location.origin);
    return { endpoint, root, rootUri, languageId: lspLanguageId.trim(), extensions };
  }, [root, hostId, isLocal, lspEndpoint, lspWorkspaceRoot, lspWorkspaceHostId, lspLanguageId, lspExtensions]);

  const [connection, setConnection] = useState<{
    config: NonNullable<typeof config>;
    status: Status;
    server: LanguageServer | null;
  } | null>(null);

  useEffect(() => {
    if (!config) return;
    let disposed = false;
    let socket: WebSocket | undefined;
    let retry: number | undefined;
    let delay = 1000;

    const reconnect = () => {
      if (disposed) return;
      setConnection({ config, status: "offline", server: null });
      retry = window.setTimeout(connect, delay);
      delay = Math.min(delay * 2, 15000);
    };

    const connect = () => {
      if (disposed) return;
      setConnection({ config, status: "connecting", server: null });
      let next: WebSocket;
      try {
        next = new WebSocket(config.endpoint);
      } catch {
        reconnect();
        return;
      }
      socket = next;
      const listeners = new Set<(message: string) => void>();
      const client = new LSPClient({
        rootUri: config.rootUri,
        timeout: 15000,
        sanitizeHTML: (html) => DOMPurify.sanitize(html, {
          FORBID_TAGS: ["img", "style", "form", "input", "button", "textarea", "select"],
          FORBID_ATTR: ["style"],
        }),
      });
      next.onmessage = ({ data }) => {
        if (typeof data === "string") listeners.forEach((listener) => listener(data));
      };
      next.onopen = () => {
        if (disposed) return;
        client.connect({
          send: (message) => next.send(message),
          subscribe: (listener) => { listeners.add(listener); },
          unsubscribe: (listener) => { listeners.delete(listener); },
        });
        void client.initializing.then(() => {
          if (!disposed && next.readyState === WebSocket.OPEN) {
            delay = 1000;
            setConnection({ config, status: "connected", server: { ...config, client } });
          }
        }, () => next.close()).catch(() => next.close());
      };
      next.onclose = () => {
        listeners.clear();
        reconnect();
      };
    };

    connect();
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      socket?.close();
    };
  }, [config]);

  if (!config) return { status: null, server: null };
  if (connection?.config !== config) return { status: "connecting", server: null };
  return { status: connection.status, server: connection.server };
}
