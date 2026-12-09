// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLanguageServer } from "../hooks/use-language-server";

const settings = vi.hoisted(() => ({ values: {} as Record<string, string> }));
vi.mock("@get-bb/plugin-sdk/app", () => ({ useSettings: () => settings }));

class FakeSocket {
  static OPEN = 1;
  static sockets: FakeSocket[] = [];
  readyState = 0;
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (event: { data: string }) => void;
  sent: string[] = [];

  constructor(readonly url: string) {
    FakeSocket.sockets.push(this);
  }

  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }

  close() {
    this.readyState = 3;
    this.onclose?.();
  }

  send(message: string) {
    this.sent.push(message);
  }

  initialized() {
    const id = JSON.parse(this.sent[0]!).id;
    this.onmessage?.({ data: JSON.stringify({
      jsonrpc: "2.0", id, result: { capabilities: { hoverProvider: true } },
    }) });
  }
}

const workspace = { hostId: "host_a", root: "/work/project", isLocal: true };

function setup(endpoint: string, hostId = "") {
  FakeSocket.sockets = [];
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  settings.values = {
    lspEndpoint: endpoint,
    lspWorkspaceRoot: workspace.root + "/",
    lspWorkspaceHostId: hostId,
    lspLanguageId: "python",
    lspExtensions: "py",
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("workspace language server", () => {
  it("requires an explicit matching host for a direct endpoint", () => {
    setup("wss://lsp.example", "host_a");
    const { result, rerender } = renderHook(({ host }) => useLanguageServer(host), {
      initialProps: { host: workspace },
    });
    expect(FakeSocket.sockets).toHaveLength(1);
    rerender({ host: { ...workspace, hostId: "host_b", isLocal: false } });
    expect(result.current.server).toBeNull();
    expect(result.current.status).toBeNull();
    expect(FakeSocket.sockets).toHaveLength(1);
  });

  it("does not match a connected machine to the server loopback endpoint", () => {
    setup("ws://127.0.0.1:39252", "host_b");
    const { result } = renderHook(() =>
      useLanguageServer({ ...workspace, hostId: "host_b", isLocal: false }),
    );
    expect(result.current.status).toBeNull();
    expect(FakeSocket.sockets).toHaveLength(0);
  });

  it("waits for a cold server and reconnects after a disconnect", async () => {
    setup("ws://127.0.0.1:39252");
    const { result, unmount } = renderHook(() => useLanguageServer(workspace));
    const first = FakeSocket.sockets[0]!;
    await act(async () => {
      first.open();
      await vi.advanceTimersByTimeAsync(3500);
      first.initialized();
    });
    expect(result.current.status).toBe("connected");
    expect(result.current.server).not.toBeNull();

    act(() => first.close());
    expect(result.current.status).toBe("offline");
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    const second = FakeSocket.sockets[1]!;
    await act(async () => {
      second.open();
      second.initialized();
    });
    expect(result.current.status).toBe("connected");
    unmount();
    await act(async () => vi.advanceTimersByTimeAsync(20000));
    expect(FakeSocket.sockets).toHaveLength(2);
  });
});
