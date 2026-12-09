import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { isLoopback, languageServerUrl, LSP_RELAY_ROUTE } from "./lsp-endpoint.js";

export function registerLanguageServerRelay(
  bb: BbPluginApi,
  readEndpoint: () => Promise<string>,
): void {
  let connections = 0;
  bb.http.experimental_websocket(LSP_RELAY_ROUTE, () => {
    let admitted = false;
    let upstream: WebSocket | undefined;
    let opening: ReturnType<typeof setTimeout> | undefined;
    const pending: string[] = [];

    const closeUpstream = () => {
      if (admitted) {
        admitted = false;
        connections -= 1;
      }
      clearTimeout(opening);
      pending.length = 0;
      upstream?.close();
      upstream = undefined;
    };

    return {
      async onOpen(socket) {
        if (connections >= 16) {
          socket.close(1013, "Too many language server connections");
          return;
        }
        admitted = true;
        connections += 1;
        try {
          const endpoint = languageServerUrl(await readEndpoint());
          if (socket.readyState !== WebSocket.OPEN) return;
          if (!endpoint || !isLoopback(endpoint) ||
              endpoint.port === new URL(bb.server.loopbackBaseUrl).port) {
            socket.close(1008, "Configure a loopback language server on a separate port");
            return;
          }

          const server = new WebSocket(endpoint);
          upstream = server;
          opening = setTimeout(() => {
            socket.close(1013, "Language server connection timed out");
            closeUpstream();
          }, 5000);
          server.onopen = () => {
            clearTimeout(opening);
            for (const message of pending.splice(0)) server.send(message);
          };
          server.onmessage = ({ data }) => {
            if (socket.readyState === WebSocket.OPEN && typeof data === "string") socket.send(data);
          };
          server.onclose = () => {
            if (upstream !== server) return;
            socket.close(1011, "Language server disconnected");
            closeUpstream();
          };
          server.onerror = () => socket.close(1011, "Language server connection failed");
        } catch {
          socket.close(1011, "Could not connect to the language server");
          closeUpstream();
        }
      },
      onMessage(socket, message) {
        if (typeof message !== "string") {
          socket.close(1003, "Expected a JSON-RPC text frame");
        } else if (upstream?.readyState === WebSocket.OPEN) {
          upstream.send(message);
        } else if (pending.length < 8 && message.length <= 65536) {
          pending.push(message);
        } else {
          socket.close(1009, "Language server initialization queue overflow");
        }
      },
      onClose: closeUpstream,
      onError: closeUpstream,
    };
  }, { auth: "local" });
}
