import { describe, expect, it } from "vitest";
import { browserLanguageServerUrl, languageServerUrl } from "./lsp-endpoint";

describe("language server transport", () => {
  it("uses the BB origin for a server-host loopback endpoint", () => {
    const loopback = new URL("ws://127.0.0.1:39252");
    expect(browserLanguageServerUrl(loopback, "https://bb.example")).toBe(
      "wss://bb.example/api/v1/plugins/files-editor/http/lsp",
    );
    expect(browserLanguageServerUrl(loopback, "http://localhost:38886")).toBe(
      "ws://localhost:38886/api/v1/plugins/files-editor/http/lsp",
    );
  });

  it("leaves remote endpoints on their own server and rejects non-WebSockets", () => {
    const remote = new URL("wss://lsp.example/path");
    expect(browserLanguageServerUrl(remote, "https://bb.example")).toBe(remote.href);
    expect(languageServerUrl("https://lsp.example/path")).toBeNull();
    expect(languageServerUrl("ws://user:password@localhost:9240")).toBeNull();
  });
});
