// @vitest-environment jsdom
import { createElement, StrictMode } from "react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { language } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SourceReader } from "../components/SourceReader";

vi.mock("@get-bb/plugin-sdk/app", () => ({
  useComposer: () => ({ insert: vi.fn(), focus: vi.fn() }),
}));

beforeEach(() => {
  // JSDOM has no layout for CodeMirror's cursor drawing.
  vi.spyOn(EditorView.prototype, "coordsAtPos").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("keeps Markdown read-only and accepts server content updates", async () => {
  const props = {
    path: "notes.md",
    absolutePath: "/work/notes.md",
    content: "- item",
    reveal: null,
    lsp: null,
    onDefinition: vi.fn(),
  };
  const { container, rerender } = render(createElement(SourceReader, props));
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
  await waitFor(() => expect(view.state.facet(language)?.name).toBe("markdown"));
  act(() => view.dispatch({ selection: { anchor: view.state.doc.length } }));
  fireEvent.keyDown(view.contentDOM, { key: "Enter" });
  fireEvent.keyDown(view.contentDOM, { key: "Backspace" });
  expect(view.state.doc.toString()).toBe("- item");

  act(() => view.dispatch({ changes: { from: 0, insert: "unexpected change" } }));
  expect(view.state.doc.toString()).toBe("- item");
  rerender(createElement(SourceReader, { ...props, content: "- reloaded" }));
  expect(view.state.doc.toString()).toBe("- reloaded");
});


it("reapplies the initial reveal when Strict Mode remounts the editor", () => {
  const { container } = render(createElement(StrictMode, null, createElement(SourceReader, {
    path: "notes.md",
    absolutePath: "/work/notes.md",
    content: ["first", "second", "third"].join("\n"),
    savedLine: 3,
    reveal: { line: 2, nonce: 1 },
    lsp: null,
    onDefinition: vi.fn(),
  })));
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
  expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(2);
});
