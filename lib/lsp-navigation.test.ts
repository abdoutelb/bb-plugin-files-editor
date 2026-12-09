import { describe, expect, it } from "vitest";
import { definitionLocation, fileUri, sameSourcePath } from "./lsp-navigation";

describe("language-server definition locations", () => {
  it("uses the path and coordinates from an LSP location", () => {
    expect(definitionLocation("/my project", {
      uri: "file:///my%20project/src/types%23extra.py",
      range: { start: { line: 10, character: 4 } },
    })).toEqual({ path: "src/types#extra.py", line: 11, column: 4 });
  });

  it("uses the symbol selection from a location link on Windows", () => {
    expect(fileUri("C:\\work folder")).toBe("file:///C:/work%20folder");
    expect(definitionLocation("C:\\work folder", {
      targetUri: "file:///c:/Work%20Folder/a.ts",
      targetSelectionRange: { start: { line: 0, character: 1 } },
    })).toEqual({ path: "a.ts", line: 1, column: 1 });
  });

  it("keeps a Windows network workspace inside its file URI authority", () => {
    const root = String.raw`\\server\share\workspace`;
    const range = { start: { line: 0, character: 0 } };
    expect(fileUri(root)).toBe("file://server/share/workspace");
    expect(definitionLocation(root, { uri: "file://server/share/workspace/code.ts", range }))
      .toEqual({ path: "code.ts", line: 1, column: 0 });
    expect(definitionLocation(root, { uri: "file://other/share/workspace/code.ts", range })).toBeNull();
  });

  it("rejects unrelated files, other authorities, and encoded traversal", () => {
    for (const uri of [
      "file:///workspace-other/a.py",
      "file://other-host/workspace/a.py",
      "file:///workspace/%2e%2e%2foutside.py",
      "https://example.com/workspace/a.py",
    ]) {
      expect(definitionLocation("/workspace", {
        uri, range: { start: { line: 0, character: 1 } },
      })).toBeNull();
    }
  });
});

it("recognizes an existing navigation target under Windows path casing", () => {
  expect(sameSourcePath("C:\\Work", "Lib.py", "lib.py")).toBe(true);
  expect(sameSourcePath("/work", "Lib.py", "lib.py")).toBe(false);
});
