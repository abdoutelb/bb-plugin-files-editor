import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Markdown,
  experimental_SourceCode as SourceCode,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { formatBytes, languageLabel } from "@/lib/file-kind";
import { findMatches, matchIndexAt, stepMatch } from "@/lib/find";
import { FindBar } from "./FindBar";
import { previewPosition, restorePreview, type ReadingPosition } from "@/lib/editor-session";
import type { FileTab } from "./use-file-tabs";

export interface FileViewProps {
  tab: FileTab;
  position?: ReadingPosition;
  onPosition?: (path: string, position: ReadingPosition) => void;
  onChangeDraft: (path: string, draft: string) => void;
  onSave: () => void;
  onReload: () => void;
  onOverwrite: () => void;
  onRetry: () => void;
  /**
   * Bumped by the surface when ⌘F is pressed. A nonce rather than a boolean so
   * a repeat press with the bar already open re-focuses and reselects it.
   */
  findRequest: number;
  onCloseFind: () => void;
  /** A search hit to bring into view in this file; `nonce` re-reveals the same line. */
  revealLine: { line: number; nonce: number } | null;
}

/** A range to select in the editor; `nonce` re-applies an unchanged range. */
interface EditorSelection {
  start: number;
  end: number;
  nonce: number;
}

export function FileView({
  tab,
  position,
  onPosition,
  onChangeDraft,
  onSave,
  onReload,
  onOverwrite,
  onRetry,
  findRequest,
  onCloseFind,
  revealLine,
}: FileViewProps) {
  const file = tab.file;

  if (file === null) {
    return tab.error === null ? (
      <Centered>
        <Icon name="Loading" aria-hidden className="size-4 animate-spin" />
        <span>Opening {tab.path}…</span>
      </Centered>
    ) : (
      <Centered tone="error">
        <Icon name="AlertTriangle" aria-hidden className="size-4" />
        <span>{tab.error}</span>
        <button
          type="button"
          onClick={onRetry}
          className="cursor-pointer font-medium underline underline-offset-2"
        >
          Try again
        </button>
      </Centered>
    );
  }

  if (file.kind === "image") {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-auto p-6">
        <img
          src={file.dataUrl}
          alt={tab.path}
          className="mx-auto max-w-full rounded-md border border-border bg-card object-contain"
        />
        <p className="mt-3 text-center text-xs text-muted-foreground">
          {formatBytes(file.sizeBytes)}
        </p>
      </div>
    );
  }

  if (file.kind === "binary") {
    return (
      <Centered>
        <Icon name="File" aria-hidden className="size-4" />
        <span>
          {file.reason} ({formatBytes(file.sizeBytes)})
        </span>
      </Centered>
    );
  }

  return (
    <TextFileView
      tab={tab}
      content={tab.draft ?? file.content}
      position={position}
      onPosition={onPosition}
      onChangeDraft={onChangeDraft}
      onSave={onSave}
      onReload={onReload}
      onOverwrite={onOverwrite}
      findRequest={findRequest}
      onCloseFind={onCloseFind}
      revealLine={revealLine}
    />
  );
}

/**
 * The text branch, split out so find state can use hooks: the cases above it
 * (loading, error, image, binary) return early, and a hook cannot sit behind
 * a conditional return.
 */
function TextFileView({
  tab,
  content,
  position,
  onPosition,
  onChangeDraft,
  onSave,
  onReload,
  onOverwrite,
  findRequest,
  onCloseFind,
  revealLine,
}: {
  tab: FileTab;
  content: string;
  position?: ReadingPosition;
  onPosition?: FileViewProps["onPosition"];
  onChangeDraft: (path: string, draft: string) => void;
  onSave: () => void;
  onReload: () => void;
  onOverwrite: () => void;
  findRequest: number;
  onCloseFind: () => void;
  revealLine: { line: number; nonce: number } | null;
}) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [index, setIndex] = useState(-1);
  const [selection, setSelection] = useState<EditorSelection | null>(null);
  const caretRef = useRef(0);
  const nonceRef = useRef(0);

  // Find reads the file's text: its offsets index the markdown source, and it
  // reveals a hit through the source viewer's line highlight. The rendered pane
  // has neither, so there is never a request while a tab is in Preview: ⌘F
  // switches the tab to Read first, and the workspace ends the session when a
  // tab enters Preview.
  const isFindOpen = findRequest > 0;

  // Each file gets its own find session. Without this, switching tabs would
  // leave the previous file's query counting matches in the new one.
  useEffect(() => {
    setQuery("");
    setIndex(-1);
    setSelection(null);
    caretRef.current = 0;
  }, [tab.path]);

  const result = useMemo(
    () => (isFindOpen ? findMatches(content, query, caseSensitive) : null),
    [caseSensitive, content, isFindOpen, query],
  );
  const matches = result?.matches ?? [];

  const select = useCallback(
    (next: number) => {
      setIndex(next);
      const match = matches[next];
      if (match === undefined) return;
      caretRef.current = match.start;
      nonceRef.current += 1;
      setSelection({ start: match.start, end: match.end, nonce: nonceRef.current });
    },
    [matches],
  );

  // Editing the query restarts the search from where the caret already is,
  // rather than jumping to the top of the file on every keystroke.
  useEffect(() => {
    if (!isFindOpen) return;
    setIndex(matchIndexAt(matches, caretRef.current));
    // `matches` is derived from the query, case flag and content; re-running on
    // the derived value would loop through the setIndex above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, caseSensitive, content, isFindOpen]);

  const step = useCallback(
    (direction: 1 | -1) => select(stepMatch(index, matches.length, direction)),
    [index, matches.length, select],
  );

  const active = matches[index];

  // SourceCode owns its scrollport, and it comes up scrolled to the END of the
  // file — so a freshly opened file showed its last line and would not scroll
  // down, because it was already there. Nor does it scroll to a highlighted
  // range it is mounted with, so a search hit would open at the wrong place.
  //
  // So this places the view itself: at the top, or at the revealed line. One
  // placement is not enough — the viewer settles after the content has been
  // measured and highlighted, several frames out — so it holds the position
  // while the content is still growing, and lets go the moment the reader
  // touches it.
  const viewRef = useRef<HTMLDivElement | null>(null);
  const seenPathRef = useRef<string | null>(null);
  const seenModeRef = useRef<FileTab["mode"] | null>(null);
  const targetLine = revealLine?.line ?? null;
  const lineCount = useMemo(() => {
    let count = 1;
    for (let index = 0; index < content.length; index += 1) {
      if (content.charCodeAt(index) === 10) count += 1;
    }
    return count;
  }, [content]);
  useEffect(() => {
    // Recorded before the mode check, so a tab that spent its first renders in
    // preview still counts as seen once it flips to read.
    const isSameFile = seenPathRef.current === tab.path;
    const previousMode = seenModeRef.current;
    seenPathRef.current = tab.path;
    seenModeRef.current = tab.mode;
    if (tab.mode === "edit" || (tab.mode === "preview" && onPosition === undefined)) return;
    // Flipping THIS file from preview to read with find open is what ⌘F on a
    // preview tab produces. The viewer mounts fresh, scrolled to the end, so
    // something has to place it — at the hit find is about to select (the one
    // at the caret, which is where the index effect lands), not at the top.
    // Only from preview, and only this file: another file's first render still
    // carries the previous tab's query, and Edit to Read pins as it always has.
    const findLine =
      isSameFile && previousMode === "preview" && isFindOpen
        ? matches[matchIndexAt(matches, caretRef.current)]?.line ?? null
        : null;
    const placeLine = targetLine ?? findLine;
    const root = viewRef.current;
    if (root === null) return;

    let frame = 0;
    let detach: (() => void) | undefined;

    const attach = () => {
      const port = tab.mode === "preview"
        ? root
        : root.querySelector<HTMLElement>("[data-bb-source-code-viewport], .overflow-y-auto");
      if (port === null) {
        frame = requestAnimationFrame(attach);
        return;
      }

      const sourceStyle = getComputedStyle(port);
      const sourceLineHeight = () =>
        parseFloat(sourceStyle.getPropertyValue("--diffs-line-height")) || Math.max(1, port.scrollHeight / lineCount);
      const sourceInset = parseFloat(sourceStyle.getPropertyValue("--diffs-gap-block")) || 0;
      const headings = () => {
        const viewportTop = port.getBoundingClientRect().top;
        return Array.from(port.querySelectorAll("h1,h2,h3,h4,h5,h6"), (heading) => ({
          text: heading.textContent ?? "",
          top: heading.getBoundingClientRect().top - viewportTop + port.scrollTop,
        }));
      };

      let requestedFullFile = false;
      const place = () => {
        if (tab.mode === "preview") {
          if (position?.mode === "preview") port.scrollTop = restorePreview(position, headings());
          return;
        }

        const line = Math.min(lineCount, placeLine ?? (position?.mode === "read" ? position.line : 1));
        const sourceTop = line === 1 ? 0 : sourceInset + (line - 1) * sourceLineHeight();
        const top = Math.max(0, sourceTop - (placeLine === null ? 0 : port.clientHeight / 3));
        // BB initially renders only the start of a large source file. Its
        // source component has no expansion prop, so use its own control when
        // the saved line is beyond the rendered text.
        if (!requestedFullFile && line > 1) {
          const expand = Array.from(port.querySelectorAll("button"))
            .find((button) => button.textContent === "Load full file");
          if (expand && top > port.scrollHeight - port.clientHeight) {
            requestedFullFile = true;
            expand.click();
            // The host also restores its own pre-expansion offset. Place the
            // saved line after that layout and its follow-up animation frame.
            const afterExpansion = () => {
              if (!placing) return;
              if (expand.isConnected || port.scrollHeight <= top) {
                frame = requestAnimationFrame(afterExpansion);
                return;
              }
              frame = requestAnimationFrame(() => {
                if (placing) place();
              });
            };
            frame = requestAnimationFrame(afterExpansion);
            return;
          }
        }

        port.scrollTop = top;
        if (placeLine !== null) record();
      };

      let placing = true;
      const record = () => {
        if (onPosition === undefined || port.clientHeight === 0) return;
        const scrollTop = Math.max(0, port.scrollTop);
        onPosition(tab.path, tab.mode === "preview"
          ? previewPosition(scrollTop, headings())
          : { mode: "read", line: Math.floor(Math.max(0, scrollTop - sourceInset) / sourceLineHeight()) + 1 });
      };
      const onScroll = () => {
        if (!placing) record();
      };
      const observer = new ResizeObserver(place);
      const release = () => {
        if (!placing) return;
        placing = false;
        observer.disconnect();
        window.clearTimeout(timer);
        port.removeEventListener("wheel", release);
        port.removeEventListener("pointerdown", release);
        port.removeEventListener("keydown", release);
      };
      const timer = window.setTimeout(release, 1500);

      place();
      if (port.firstElementChild !== null) observer.observe(port.firstElementChild);
      port.addEventListener("wheel", release, { passive: true });
      port.addEventListener("pointerdown", release);
      port.addEventListener("keydown", release);
      if (onPosition !== undefined) port.addEventListener("scroll", onScroll, { passive: true });
      detach = () => {
        port.removeEventListener("scroll", onScroll);
        release();
      };
    };

    attach();
    return () => {
      cancelAnimationFrame(frame);
      detach?.();
    };
    // `matches` is read but not depended on: typing in the find bar or stepping
    // to the next hit must not re-run this and pin a file the reader is already
    // moving around in. The reveal nonce IS depended on: opening the same search
    // hit again re-places. Capturing a position must never rerun placement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.path, tab.mode, targetLine, revealLine?.nonce]);

  // In the editor there is no host viewer to scroll for us: put the caret at
  // the start of the revealed line, which the selection effect scrolls to.
  useEffect(() => {
    if (tab.mode !== "edit" || revealLine === null) return;
    let offset = 0;
    for (let line = 1; line < revealLine.line && offset !== -1; line += 1) {
      offset = content.indexOf("\n", offset);
      if (offset !== -1) offset += 1;
    }
    if (offset === -1) return;
    const lineEnd = content.indexOf("\n", offset);
    caretRef.current = offset;
    nonceRef.current += 1;
    setSelection({
      start: offset,
      end: lineEnd === -1 ? content.length : lineEnd,
      nonce: nonceRef.current,
    });
    // Keyed on the nonce: re-running on every keystroke would yank the caret.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealLine?.nonce, tab.mode]);

  // Rendering is one synchronous parse of the whole document, so it runs when
  // the text changes, not on every render the workspace around it causes.
  const markdown = useMemo(
    () => (tab.mode === "preview" ? <Markdown content={content} /> : null),
    [content, tab.mode],
  );

  // A find hit wins while the find bar is in use; otherwise the search hit.
  const highlighted =
    active !== undefined
      ? { start: active.line, end: active.line }
      : revealLine !== null
        ? { start: revealLine.line, end: revealLine.line }
        : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {isFindOpen ? (
        <FindBar
          query={query}
          onQueryChange={setQuery}
          caseSensitive={caseSensitive}
          onCaseSensitiveChange={setCaseSensitive}
          index={index}
          total={matches.length}
          truncated={result?.truncated ?? false}
          onStep={step}
          onClose={onCloseFind}
          focusRequest={findRequest}
        />
      ) : null}
      <SaveNotice tab={tab} onReload={onReload} onOverwrite={onOverwrite} />
      {tab.mode === "edit" ? (
        <CodeEditor
          path={tab.path}
          value={content}
          onChange={(next) => onChangeDraft(tab.path, next)}
          onSave={onSave}
          selection={selection}
          onCaretChange={(position) => {
            caretRef.current = position;
          }}
        />
      ) : tab.mode === "preview" ? (
        // The mirror image of the branch below. Markdown's root is a plain
        // block that grows to its content and owns no scrolling at all, so the
        // scrollport has to come from here, or the pane is simply clipped at
        // the first screen. The inner div is only a measure: prose run to the
        // full width of a widescreen panel is unreadable, and the host styles
        // everything within it.
        //
        // `content` is the draft where there is one — flipping to Preview
        // mid-edit has to show what the tab's dirty dot is promising.
        // Keyed: this div is the scrollport, and React would otherwise reuse
        // the node across a tab switch, opening the next document at the
        // scroll offset of the last one.
        // Focusable and named, like the editor: PageDown scrolls it without a
        // click first, and a screen reader can tell the panes apart.
        <div
          key={tab.path}
          ref={viewRef}
          tabIndex={0}
          role="region"
          aria-label={`Preview of ${tab.path}`}
          className="min-h-0 flex-1 overflow-auto focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
        >
          <div className="mx-auto w-full max-w-[52rem] p-5">
            {markdown}
          </div>
        </div>
      ) : (
        // Deliberately NOT wrapped in a scroll container. SourceCode's own root
        // is `flex-1 overflow-y-auto` — it means to be the scrollport. Wrapping
        // it let it expand to full content height, so it never scrolled and its
        // scroll-into-view had nothing to move, which is what broke the find
        // reveal. Bounded by this column, it scrolls natively.
        // A plain wrapper, deliberately with no overflow of its own: it exists
        // to reach SourceCode's scrollport, not to become a second one.
        <div ref={viewRef} className="flex min-h-0 flex-1 flex-col">
        <SourceCode
          content={content}
          path={tab.path}
          overflow="scroll"
          // The host viewer owns scroll-into-view, so highlighting the line is
          // also what reveals it.
          highlightedLines={highlighted}
          className="min-h-0 flex-1 text-[13px]"
        />
        </div>
      )}
    </div>
  );
}

/**
 * A plain textarea with a matching gutter. BB's own source viewer owns
 * highlighting for reading; editing only needs a caret, a monospace grid, and
 * line numbers that stay glued to it while it scrolls.
 */
function CodeEditor({
  path,
  value,
  onChange,
  onSave,
  selection,
  onCaretChange,
}: {
  path: string;
  value: string;
  onChange: (next: string) => void;
  onSave: () => void;
  selection: EditorSelection | null;
  onCaretChange: (position: number) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLPreElement | null>(null);

  const lineCount = useMemo(() => value.split("\n").length, [value]);
  // One text node rather than one element per line: a 100k-line lock file would
  // otherwise remount its whole gutter on every keystroke.
  const gutterText = useMemo(
    () => Array.from({ length: lineCount }, (_, index) => index + 1).join("\n"),
    [lineCount],
  );

  useEffect(() => {
    textareaRef.current?.focus();
  }, [path]);

  // Reveal a find hit: select it, then scroll the caret's line to the middle.
  // `selectionStart` alone does not scroll a textarea, and blur/refocus would
  // steal the keyboard back from the find field.
  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea === null || selection === null) return;
    textarea.setSelectionRange(selection.start, selection.end);

    const lineHeight = 20;
    const linesAbove = value.slice(0, selection.start).split("\n").length - 1;
    const target =
      linesAbove * lineHeight - textarea.clientHeight / 2 + lineHeight;
    textarea.scrollTop = Math.max(0, target);
    if (gutterRef.current !== null) {
      gutterRef.current.scrollTop = textarea.scrollTop;
    }
    // `value` is read for the line count only; re-running on every keystroke
    // would fight the caret. The nonce is what makes a repeat hit re-apply.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection?.nonce]);

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-background font-mono text-[13px] leading-5">
      <pre
        ref={gutterRef}
        aria-hidden
        className="shrink-0 overflow-hidden border-r border-border bg-surface-recessed px-2 py-3 text-right font-mono text-[13px] leading-5 tabular-nums text-muted-foreground select-none"
      >
        {gutterText}
      </pre>
      <textarea
        ref={textareaRef}
        value={value}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        aria-label={`Edit ${path}`}
        onScroll={(event) => {
          if (gutterRef.current !== null) {
            gutterRef.current.scrollTop = event.currentTarget.scrollTop;
          }
        }}
        onChange={(event) => {
          onCaretChange(event.target.selectionStart);
          onChange(event.target.value);
        }}
        onSelect={(event) => onCaretChange(event.currentTarget.selectionStart)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            // The workspace root handles ⌘S too; without this the keystroke
            // bubbles and fires a second write against the same guard hash,
            // which comes back as a conflict that never happened.
            event.stopPropagation();
            onSave();
            return;
          }
          if (event.key === "Tab") {
            event.preventDefault();
            event.stopPropagation();
            insertAtCaret(event.currentTarget, "  ", onChange);
          }
        }}
        // No soft wrap: the gutter renders one row per logical line, so a
        // wrapped line would make every number below it drift.
        wrap="off"
        className={cn(
          "min-h-0 flex-1 resize-none bg-transparent py-3 pr-4 pl-3 text-foreground",
          "overflow-auto whitespace-pre",
          "focus-visible:outline-none",
        )}
      />
    </div>
  );
}

function insertAtCaret(
  textarea: HTMLTextAreaElement,
  text: string,
  onChange: (next: string) => void,
): void {
  const { selectionStart, selectionEnd, value } = textarea;
  const next = `${value.slice(0, selectionStart)}${text}${value.slice(selectionEnd)}`;
  onChange(next);
  requestAnimationFrame(() => {
    const caret = selectionStart + text.length;
    textarea.setSelectionRange(caret, caret);
  });
}

function SaveNotice({
  tab,
  onReload,
  onOverwrite,
}: {
  tab: FileTab;
  onReload: () => void;
  onOverwrite: () => void;
}) {
  if (tab.save.kind === "conflict") {
    return (
      <NoticeRow tone="error">
        {tab.path} changed on disk since you opened it.
        <NoticeAction onClick={onReload}>Reload</NoticeAction>
        <NoticeAction onClick={onOverwrite}>Overwrite</NoticeAction>
      </NoticeRow>
    );
  }
  if (tab.save.kind === "error") {
    return <NoticeRow tone="error">{tab.save.message}</NoticeRow>;
  }
  if (tab.file?.kind === "text" && !tab.file.editable && tab.mode === "edit") {
    return (
      <NoticeRow tone="warning">
        This file is too large to edit here — it is shown read-only.
      </NoticeRow>
    );
  }
  return null;
}

function NoticeRow({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone: "error" | "warning";
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex shrink-0 items-center gap-2 px-4 py-1.5 text-xs",
        tone === "error"
          ? "bg-surface-destructive text-destructive-text"
          : "bg-surface-attention text-foreground",
      )}
    >
      {children}
    </div>
  );
}

function NoticeAction({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="cursor-pointer rounded-sm font-medium underline underline-offset-2 hover:opacity-80 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
    >
      {children}
    </button>
  );
}

function Centered({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone?: "error";
}) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-wrap items-center justify-center gap-2 p-8 text-sm",
        tone === "error" ? "text-destructive-text" : "text-muted-foreground",
      )}
    >
      {children}
    </div>
  );
}

export function fileMetaLabel(tab: FileTab): string {
  if (tab.file === null) return "";
  const language = languageLabel(tab.path);
  if (tab.file.kind === "text") {
    const lines = tab.file.content === "" ? 0 : tab.file.content.split("\n").length;
    return `${language} · ${lines.toLocaleString()} lines · ${formatBytes(tab.file.sizeBytes)}`;
  }
  return `${language} · ${formatBytes(tab.file.sizeBytes)}`;
}
