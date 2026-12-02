import { expect, it } from "vitest";
import { sourceLanguage } from "./source-language";

it.each(["app.php", "init.lua", "styles.scss", "Dockerfile"])(
  "loads a syntax grammar for %s",
  async (path) => expect(await sourceLanguage(path)).toBeDefined(),
);

it("falls back to plain text when the catalog has no match", async () => {
  expect(await sourceLanguage("notes.unknown-suffix")).toBeUndefined();
});
