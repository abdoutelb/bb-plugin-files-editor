import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import plugin from "../server";
import {
  createEditorSessionSaves,
  EMPTY_SESSION,
  editorSessionSchema,
  previewPosition,
  restorePreview,
} from "./editor-session";

describe("editor session RPC", () => {
  it("round-trips tabs and positions, isolated per thread", async () => {
    type Metadata = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["getPluginMetadata"]>>;
    const stored = new Map<string, Metadata>();
    const { bb, harness } = createFakePluginHost({
      pluginId: "files-editor",
      sdk: {
        threads: {
          getPluginMetadata: async ({ threadId }) => stored.get(threadId) ?? {},
          updatePluginMetadata: async ({ threadId, set }) => {
            const metadata = { ...stored.get(threadId), ...set };
            stored.set(threadId, metadata);
            return metadata;
          },
        },
      },
    });
    try {
      await plugin(bb);
      const read = (threadId: string) => harness.behavior.callRpc("readEditorSession", { threadId });
      const write = (threadId: string, session: unknown) =>
        harness.behavior.callRpc("writeEditorSession", { threadId, session });

      const session = {
        tabs: [
          { path: "src/index.ts", mode: "read", position: { mode: "read", line: 84 } },
          { path: "README.md", mode: "preview", position: { mode: "preview", top: 210, heading: { text: "Intro", occurrence: 0, offset: 20 } } },
        ],
        activePath: "README.md",
      };

      expect(await read("thr_a")).toEqual(EMPTY_SESSION);
      await write("thr_a", session);
      expect(await read("thr_a")).toEqual(session);
      expect(await read("thr_b")).toEqual(EMPTY_SESSION);
      await write("thr_a", EMPTY_SESSION);
      expect(await read("thr_a")).toEqual(EMPTY_SESSION);
    } finally {
      await harness.lifecycle.dispose();
    }
  });

  it("rejects a session with duplicate paths or a missing active tab", () => {
    const tab = { path: "README.md", mode: "preview" };
    expect(editorSessionSchema.safeParse({ tabs: [tab, tab], activePath: tab.path }).success).toBe(false);
    expect(editorSessionSchema.safeParse({ tabs: [tab], activePath: "other.md" }).success).toBe(false);
  });
});

describe("Markdown reading position", () => {
  const headings = [
    { text: "Title", top: 40 },
    { text: "Details", top: 200 },
    { text: "Details", top: 430 },
  ];

  it("tracks a heading by text and occurrence across reflow and inserted headings", () => {
    const position = previewPosition(480, headings);
    expect(position.heading).toEqual({ text: "Details", occurrence: 1, offset: 50 });
    expect(restorePreview(position, [
      { text: "Intro", top: 10 },
      { text: "Title", top: 100 },
      { text: "Details", top: 300 },
      { text: "Details", top: 700 },
    ])).toBe(750);
  });

  it("falls back to the absolute offset above the first heading or after heading removal", () => {
    expect(previewPosition(20, headings)).toEqual({ mode: "preview", top: 20 });
    const position = previewPosition(480, headings);
    expect(restorePreview(position, headings.slice(0, 2))).toBe(480);
  });
});

it("exposes the latest queued session immediately and coalesces slow saves", async () => {
  const saves = createEditorSessionSaves();
  const first = { tabs: [{ path: "first.ts", mode: "read" as const }], activePath: "first.ts" };
  const last = { tabs: [{ path: "last.ts", mode: "read" as const }], activePath: "last.ts" };
  const pending: Array<() => void> = [];
  const write = vi.fn(() => new Promise<void>((resolve) => pending.push(resolve)));

  saves.save("thr_a", first, write);
  saves.save("thr_a", EMPTY_SESSION, write);
  saves.save("thr_a", last, write);
  expect(saves.latest("thr_a")).toEqual(last);
  expect(saves.latest("thr_b")).toBeUndefined();
  expect(write.mock.calls).toEqual([[first]]);

  pending.shift()?.();
  await Promise.resolve();
  expect(write.mock.calls).toEqual([[first], [last]]);

  pending.shift()?.();
  await Promise.resolve();
  expect(saves.latest("thr_a")).toBeUndefined();
});

it("keeps the latest snapshot available for retry after a failed final write", async () => {
  const saves = createEditorSessionSaves();
  const write = vi.fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(null);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    saves.save("thr_a", EMPTY_SESSION, write);
    await Promise.resolve();
    expect(saves.latest("thr_a")).toEqual(EMPTY_SESSION);

    saves.save("thr_a", EMPTY_SESSION, write);
    await Promise.resolve();
    expect(write).toHaveBeenCalledTimes(2);
    expect(saves.latest("thr_a")).toBeUndefined();
  } finally {
    warn.mockRestore();
  }
});

it("retries if the panel re-enters before its pending write fails", async () => {
  const saves = createEditorSessionSaves();
  let fail!: (error: Error) => void;
  const write = vi.fn()
    .mockReturnValueOnce(new Promise<void>((_, reject) => { fail = reject; }))
    .mockResolvedValueOnce(null);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    saves.save("thr_a", EMPTY_SESSION, write);
    saves.save("thr_a", EMPTY_SESSION, write);
    fail(new Error("offline"));
    await Promise.resolve();
    await Promise.resolve();
    expect(write).toHaveBeenCalledTimes(2);
    expect(saves.latest("thr_a")).toBeUndefined();
  } finally {
    warn.mockRestore();
  }
});
