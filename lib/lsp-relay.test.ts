import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerLanguageServerRelay } from "./lsp-relay";

type Register = BbPluginApi["http"]["experimental_websocket"];
type Handler = Parameters<Register>[1];
type Context = Parameters<Handler>[0];
type Handlers = ReturnType<Handler>;
type Socket = Parameters<NonNullable<Handlers["onOpen"]>>[0];

class Upstream {
  static OPEN = 1;
  static sockets: Upstream[] = [];
  readyState = 0;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  onerror?: () => void;
  send = vi.fn();
  close = vi.fn();

  constructor(readonly url: URL) {
    Upstream.sockets.push(this);
  }

  open() {
    this.readyState = Upstream.OPEN;
    this.onopen?.();
  }
}

function setup(endpoint: string) {
  Upstream.sockets = [];
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", Upstream);
  const register = vi.fn<Register>();
  const bb = {
    http: { experimental_websocket: register },
    server: { loopbackBaseUrl: "http://127.0.0.1:38886" },
  } as unknown as BbPluginApi;
  registerLanguageServerRelay(bb, async () => endpoint);
  const [route, handler, options] = register.mock.calls[0]!;
  expect(route).toBe("/lsp");
  expect(options).toEqual({ auth: "local" });
  return () => {
    const socket: Socket = { readyState: 1, send: vi.fn(), close: vi.fn() };
    const handlers = handler({} as Context);
    return { socket, handlers };
  };
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("loopback LSP relay", () => {
  it("buffers initialization and forwards text in both directions", async () => {
    const { handlers, socket } = setup("ws://127.0.0.1:39252")();
    await handlers.onOpen?.(socket);
    await handlers.onMessage?.(socket, "initialize");
    const upstream = Upstream.sockets[0]!;
    expect(upstream.send).not.toHaveBeenCalled();
    upstream.open();
    expect(upstream.send).toHaveBeenCalledWith("initialize");
    upstream.onmessage?.({ data: "initialized" });
    expect(socket.send).toHaveBeenCalledWith("initialized");
    await handlers.onClose?.(socket, { code: 1000, reason: "" });
    expect(upstream.close).toHaveBeenCalledOnce();
  });

  it.each(["ws://127.0.0.1:38886", "wss://other.example"])("rejects %s", async (url) => {
    const { handlers, socket } = setup(url)();
    await handlers.onOpen?.(socket);
    expect(socket.close).toHaveBeenCalledWith(1008, expect.any(String));
    expect(Upstream.sockets).toHaveLength(0);
  });

  it("caps simultaneous connections and releases slots on close", async () => {
    const make = setup("ws://127.0.0.1:39252");
    const clients = Array.from({ length: 16 }, make);
    for (const { handlers, socket } of clients) await handlers.onOpen?.(socket);
    const excess = make();
    await excess.handlers.onOpen?.(excess.socket);
    expect(excess.socket.close).toHaveBeenCalledWith(1013, expect.any(String));

    const first = clients[0]!;
    await first.handlers.onClose?.(first.socket, { code: 1000, reason: "" });
    const replacement = make();
    await replacement.handlers.onOpen?.(replacement.socket);
    expect(replacement.socket.close).not.toHaveBeenCalled();
    expect(Upstream.sockets).toHaveLength(17);
  });
});
