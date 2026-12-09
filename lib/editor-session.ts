import { z } from "zod";

export const MAX_TABS = 12;

const pathSchema = z.string().min(1).max(4096);
const offsetSchema = z.number().nonnegative();
const headingSchema = z.object({
  text: z.string().max(160),
  occurrence: z.int().nonnegative(),
  offset: offsetSchema,
});
const positionSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("read"), line: z.int().positive() }),
  z.object({
    mode: z.literal("preview"),
    top: offsetSchema,
    heading: headingSchema.optional(),
  }),
]);

const savedTabSchema = z.object({
  path: pathSchema,
  mode: z.enum(["read", "preview"]),
  position: positionSchema.optional(),
});

export const editorSessionSchema = z.object({
  tabs: z.array(savedTabSchema).max(MAX_TABS),
  activePath: pathSchema.nullable(),
}).refine(({ tabs, activePath }) =>
  new Set(tabs.map(({ path }) => path)).size === tabs.length &&
  (tabs.length === 0 ? activePath === null : tabs.some(({ path }) => path === activePath)),
);

export type EditorSession = z.infer<typeof editorSessionSchema>;
export type ReadingPosition = z.infer<typeof positionSchema>;
type PreviewPosition = Extract<ReadingPosition, { mode: "preview" }>;

export const EMPTY_SESSION: EditorSession = { tabs: [], activePath: null };

interface Heading {
  text: string;
  top: number;
}

export function previewPosition(top: number, headings: readonly Heading[]): PreviewPosition {
  let index = headings.length - 1;
  while (index >= 0 && headings[index]!.top > top) index -= 1;
  const heading = headings[index];
  if (heading === undefined) return { mode: "preview", top };

  const text = heading.text.slice(0, 160);
  const occurrence = headings.slice(0, index)
    .filter((earlier) => earlier.text.slice(0, 160) === text).length;
  return { mode: "preview", top, heading: { text, occurrence, offset: top - heading.top } };
}

export function restorePreview(position: PreviewPosition, headings: readonly Heading[]): number {
  if (position.heading === undefined) return position.top;
  const { text, occurrence, offset } = position.heading;
  const heading = headings.filter((item) => item.text.slice(0, 160) === text)[occurrence];
  return heading === undefined ? position.top : heading.top + offset;
}

/** One request in flight per thread. Intermediate scroll updates can be skipped. */
export function createEditorSessionSaves() {
  const pending = new Map<string, { latest: EditorSession; running: boolean; retry: boolean }>();
  return {
    latest: (threadId: string) => pending.get(threadId)?.latest,
    save(threadId: string, session: EditorSession, write: (session: EditorSession) => Promise<unknown>) {
      const entry = pending.get(threadId) ?? { latest: session, running: false, retry: false };
      entry.latest = session;
      if (entry.running) {
        entry.retry = true;
        return;
      }

      entry.running = true;
      pending.set(threadId, entry);
      void (async () => {
        for (;;) {
          const written = entry.latest;
          entry.retry = false;
          try {
            await write(written);
            if (written === entry.latest) {
              pending.delete(threadId);
              return;
            }
          } catch (error) {
            console.warn("Could not save Project Files session", error);
            if (written === entry.latest && !entry.retry) {
              // Keep the unsaved position for the next panel visit or edit.
              entry.running = false;
              return;
            }
          }
        }
      })();
    },
  };
}
