import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../server";
import {
  createEditorSessionSaves,
  MAX_TABS,
  type EditorSession,
  type ReadingPosition,
} from "@/lib/editor-session";
import type { FileTabsApi } from "@/components/use-file-tabs";

const saves = createEditorSessionSaves();

export function useThreadEditorSession(threadId: string) {
  const rpc = useRpc<typeof rpcContract>();
  const [initial, setInitial] = useState<EditorSession | null | undefined>();
  const [attempt, setAttempt] = useState(0);

  const save = useCallback((session: EditorSession) => {
    saves.save(threadId, session, (latest) =>
      rpc.call("writeEditorSession", { threadId, session: latest }),
    );
  }, [rpc, threadId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // A quick switch can return while the last scroll update is in flight.
        const pending = saves.latest(threadId);
        if (pending !== undefined) save(pending);
        const session = pending ?? await rpc.call("readEditorSession", { threadId });
        if (!cancelled) setInitial(session);
      } catch (error) {
        console.warn("Could not restore Project Files session", error);
        if (!cancelled) setInitial(null);
      }
    })();
    return () => { cancelled = true; };
  }, [attempt, rpc, save, threadId]);

  const retry = () => {
    setInitial(undefined);
    setAttempt((current) => current + 1);
  };

  return { initial, retry, save };
}

export function useEditorSession(
  initial: EditorSession | undefined,
  save: ((session: EditorSession) => void) | undefined,
  { tabs, activePath }: FileTabsApi,
) {
  const session = useRef<EditorSession | undefined>(initial);
  const timer = useRef<number | undefined>(undefined);

  const flush = useCallback(() => {
    if (timer.current === undefined) return;
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (session.current !== undefined) save?.(session.current);
  }, [save]);

  useLayoutEffect(() => () => flush(), [flush]);

  useLayoutEffect(() => {
    if (save === undefined || session.current === undefined) return;
    const positions = new Map(session.current.tabs.map((tab) => [tab.path, tab.position]));
    // A session can exceed the usual limit only when every other tab is dirty.
    // Keep the active tab and the newest other tabs on restore.
    const recent = tabs.filter(({ path }) => path !== activePath).slice(1 - MAX_TABS);
    const next: EditorSession = {
      tabs: tabs
        .filter((tab) => tab.path === activePath || recent.includes(tab))
        .map(({ path, mode }) => {
          const position = positions.get(path);
          return {
            path,
            mode: mode === "preview" ? "preview" : "read",
            ...(position === undefined ? {} : { position }),
          };
        }),
      activePath,
    };
    if (JSON.stringify(next) === JSON.stringify(session.current)) return;
    session.current = next;
    window.clearTimeout(timer.current);
    timer.current = undefined;
    save(next);
  }, [activePath, flush, save, tabs]);

  const recordPosition = useCallback((path: string, position: ReadingPosition) => {
    const current = session.current;
    const tab = current?.tabs.find((tab) => tab.path === path);
    if (current === undefined || tab === undefined) return;
    if (JSON.stringify(tab.position) === JSON.stringify(position)) return;
    session.current = {
      ...current,
      tabs: current.tabs.map((entry) => entry === tab ? { ...entry, position } : entry),
    };
    timer.current ??= window.setTimeout(flush, 200);
  }, [flush]);

  const position = session.current?.tabs.find((tab) => tab.path === activePath)?.position;
  return { position, recordPosition: save === undefined ? undefined : recordPosition };
}
