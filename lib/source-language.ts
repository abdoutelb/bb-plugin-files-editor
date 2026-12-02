import { LanguageDescription, type Language } from "@codemirror/language";
import { languages } from "@codemirror/language-data";

export async function sourceLanguage(path: string): Promise<Language | undefined> {
  const grammar = LanguageDescription.matchFilename(languages, path);
  // LanguageSupport can supply editing commands. The reader only needs its grammar.
  return grammar ? (await grammar.load()).language : undefined;
}
