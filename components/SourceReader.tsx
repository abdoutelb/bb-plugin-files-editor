import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useComposer } from "@get-bb/plugin-sdk/app";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { Annotation, Compartment, EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, drawSelection, keymap, lineNumbers, type Command, type DecorationSet } from "@codemirror/view";
import { hoverTooltips, LSPPlugin } from "@codemirror/lsp-client";
import { definitionLocation, fileUri, type DefinitionResponse, type SourceLocation } from "@/lib/lsp-navigation";
import type { LanguageServer } from "@/hooks/use-language-server";
import { extensionOf } from "@/lib/file-kind";
import { sourceLanguage } from "@/lib/source-language";
import { cursorCharLeft, cursorCharRight, cursorLineDown, cursorLineUp } from "@codemirror/commands";

interface SourceReaderProps {
  path: string;
  absolutePath: string;
  content: string;
  savedLine?: number;
  reveal: { line: number; column?: number; nonce: number } | null;
  findLine?: number;
  lsp: LanguageServer | null;
  onReadLine?: (line: number) => void;
  onDefinition: (from: SourceLocation, to: SourceLocation) => void;
}

const reloadSource = Annotation.define<boolean>();
const markLine = StateEffect.define<number>();
const highlight = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(markLine)) {
        value = effect.value < 0 ? Decoration.none
          : Decoration.set([Decoration.line({ class: "cm-revealed-line" }).range(effect.value)]);
      }
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "1px solid var(--color-ring, currentColor)", outlineOffset: "-1px" },
  ".cm-scroller": { overflow: "auto", lineHeight: "1.5" },
  ".cm-content": { padding: "8px 0" },
  ".cm-gutters": { backgroundColor: "transparent", borderRight: "0", color: "inherit", opacity: "0.55" },
  ".cm-cursor": { borderLeftColor: "currentColor" },
  ".cm-revealed-line": { backgroundColor: "color-mix(in srgb, currentColor 12%, transparent)" },
  ".cm-tooltip": { background: "var(--color-popover, Canvas)", color: "var(--color-popover-foreground, CanvasText)" },
  ".cm-lsp-hover-tooltip": { padding: "6px 8px", maxWidth: "min(36rem, 90vw)", overflowWrap: "anywhere" },
  ".cm-lsp-hover-tooltip pre": { whiteSpace: "pre-wrap", fontFamily: "monospace" },
});

const sourceColors = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: "light-dark(#7025a1, #d9a7f3)" },
  { tag: [tags.string, tags.regexp, tags.escape], color: "light-dark(#9e2927, #edac91)" },
  { tag: [tags.atom, tags.bool, tags.number], color: "light-dark(#1957a0, #8bbffa)" },
  { tag: [tags.typeName, tags.className, tags.namespace], color: "light-dark(#116756, #80d0bd)" },
  { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], color: "light-dark(#174fad, #a7c4fb)" },
  { tag: [tags.comment, tags.meta], color: "var(--color-muted-foreground, GrayText)" },
  { tag: [tags.link, tags.url], textDecoration: "underline" },
  { tag: [tags.heading, tags.strong], fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
]);

function firstVisibleLine(view: EditorView): number {
  return view.state.doc.lineAt(view.lineBlockAtHeight(
    view.scrollDOM.getBoundingClientRect().top - view.documentTop,
  ).from).number;
}

function moveReadingCursor(command: Command): Command {
  return (view) => {
    const caret = view.coordsAtPos(view.state.selection.main.head);
    const viewport = view.scrollDOM.getBoundingClientRect();
    if (!caret || caret.top < viewport.top || caret.bottom > viewport.bottom) {
      const line = view.state.doc.line(firstVisibleLine(view));
      view.dispatch({ selection: { anchor: line.from } });
    }
    return command(view);
  };
}

export function SourceReader(props: SourceReaderProps) {
  const { path, absolutePath, content, savedLine, reveal, findLine, lsp } = props;
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const current = useRef(props);
  current.current = props;
  const definitionRequest = useRef(0);
  const appliedReveal = useRef<number | undefined>(undefined);
  const [grammar] = useState(() => new Compartment());
  const [languageServer] = useState(() => new Compartment());
  const [selection, setSelection] = useState<{ from: number; to: number } | null>(null);
  const composer = useComposer();

  useLayoutEffect(() => {
    if (!host.current) return;
    appliedReveal.current = undefined;

    function requestDefinition(view: EditorView, offset: number): boolean {
      const plugin = LSPPlugin.get(view);
      const server = current.current.lsp;
      if (plugin === null || server === null || plugin.client !== server.client ||
          !plugin.client.serverCapabilities?.definitionProvider) return false;

      const request = ++definitionRequest.current;
      const doc = view.state.doc;
      const position = plugin.toPosition(offset);
      plugin.client.sync();
      void plugin.client.request<unknown, DefinitionResponse>("textDocument/definition", {
        textDocument: { uri: plugin.uri },
        position,
      }).then((response) => {
        if (request !== definitionRequest.current || editor.current !== view || view.state.doc !== doc ||
            current.current.lsp !== server || response === null) return;
        for (const result of Array.isArray(response) ? response : [response]) {
          const target = definitionLocation(server.root, result);
          if (target) {
            current.current.onDefinition({ path, line: position.line + 1, column: position.character }, target);
            break;
          }
        }
      }).catch(() => {
        // The request can time out or the server can disconnect while reading.
      });
      return true;
    }

    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: current.current.content,
        extensions: [
          theme,
          highlight,
          lineNumbers(),
          drawSelection(),
          syntaxHighlighting(sourceColors),
          EditorState.readOnly.of(true),
          // Reading must remain immutable even if a grammar supplies commands.
          EditorState.changeFilter.of((transaction) => transaction.annotation(reloadSource) === true),
          EditorView.editable.of(false),
          EditorView.contentAttributes.of({
            tabindex: "0",
            role: "textbox",
            "aria-readonly": "true",
            "aria-multiline": "true",
            "aria-label": "Source of " + path,
          }),
          grammar.of([]),
          languageServer.of([]),
          keymap.of([
            { key: "F12", run: (view) => requestDefinition(view, view.state.selection.main.head) },
            { key: "ArrowLeft", run: moveReadingCursor(cursorCharLeft) },
            { key: "ArrowRight", run: moveReadingCursor(cursorCharRight) },
            { key: "ArrowUp", run: moveReadingCursor(cursorLineUp) },
            { key: "ArrowDown", run: moveReadingCursor(cursorLineDown) },
          ]),
          EditorView.domEventHandlers({
            click(event, view) {
              if ((!event.metaKey && !event.ctrlKey) || event.button !== 0 || event.shiftKey || event.altKey) return false;
              const offset = view.posAtCoords({ x: event.clientX, y: event.clientY });
              return offset !== null && requestDefinition(view, offset);
            },
            scroll(_event, view) {
              if (view.scrollDOM.clientHeight > 0) current.current.onReadLine?.(firstVisibleLine(view));
            },
          }),
          EditorView.updateListener.of((update) => {
            if (!update.selectionSet && !update.docChanged) return;
            const { from, to, empty } = update.state.selection.main;
            setSelection(empty ? null : { from, to });
          }),
        ],
      }),
    });
    editor.current = view;
    const initialLine = current.current.savedLine;
    if (initialLine !== undefined && initialLine > 1) {
      const offset = view.state.doc.line(Math.min(initialLine, view.state.doc.lines)).from;
      view.dispatch({ effects: EditorView.scrollIntoView(offset, { y: "start", yMargin: 0 }) });
    }
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, [path, grammar, languageServer]);

  useEffect(() => {
    const view = editor.current;
    if (!view) return;
    let disposed = false;
    void sourceLanguage(path).then((language) => {
      if (!disposed && language) view.dispatch({ effects: grammar.reconfigure(language) });
    }).catch(() => {
      // The source remains readable if a grammar fails to load.
    });
    return () => { disposed = true; };
  }, [path, grammar]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (!view) return;
    const uri = fileUri(absolutePath);
    const extension = extensionOf(path);
    const enabled = lsp && uri && lsp.extensions.includes(extension);
    view.dispatch({ effects: languageServer.reconfigure(
      enabled ? [lsp.client.plugin(uri, lsp.languageId), hoverTooltips()] : [],
    ) });
  }, [absolutePath, path, languageServer, lsp]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (!view || view.state.doc.toString() === content.replace(/\r\n?/g, "\n")) return;
    const line = firstVisibleLine(view);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: content },
      annotations: reloadSource.of(true),
    });
    const offset = view.state.doc.line(Math.min(line, view.state.doc.lines)).from;
    view.dispatch({ effects: EditorView.scrollIntoView(offset, { y: "start", yMargin: 0 }) });
  }, [content]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (!view) return;
    definitionRequest.current += 1;
    const newReveal = reveal !== null && reveal.nonce !== appliedReveal.current;
    appliedReveal.current = reveal?.nonce;
    const line = findLine ?? (newReveal ? reveal.line : undefined);
    if (line === undefined) {
      view.dispatch({ effects: markLine.of(-1) });
      return;
    }
    const row = view.state.doc.line(Math.min(line, view.state.doc.lines));
    const column = findLine === undefined ? reveal?.column ?? 0 : 0;
    const offset = Math.min(row.to, row.from + column);
    view.dispatch({
      selection: { anchor: offset },
      effects: [markLine.of(row.from), EditorView.scrollIntoView(offset, { y: "center" })],
    });
  }, [findLine, reveal?.line, reveal?.column, reveal?.nonce]);

  const quote = () => {
    const view = editor.current;
    if (!view || !selection) return;
    const { doc } = view.state;
    const first = doc.lineAt(selection.from);
    const last = doc.lineAt(selection.to - 1);
    const range = first.number === last.number ? first.number : first.number + "-" + last.number;
    composer.insert(path + ":" + range + "\n" + doc.sliceString(first.from, last.to), { at: "end", block: true });
    composer.focus();
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 text-[13px]" ref={host} />
      {selection !== null ? (
        <button type="button" className="absolute right-3 top-2 z-10 rounded border border-border bg-background px-2 py-1 text-xs" onClick={quote}>
          Add to chat
        </button>
      ) : null}
    </div>
  );
}
