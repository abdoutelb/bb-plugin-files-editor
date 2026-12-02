import { StreamLanguage } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { yaml } from "@codemirror/legacy-modes/mode/yaml";
import { extensionOf } from "./file-kind";

export function sourceLanguage(path: string): Extension {
  switch (extensionOf(path)) {
    case "js": case "mjs": case "cjs": return javascript();
    case "jsx": return javascript({ jsx: true });
    case "ts": case "mts": case "cts": return javascript({ typescript: true });
    case "tsx": return javascript({ typescript: true, jsx: true });
    case "py": case "pyi": return python();
    case "json": case "jsonc": return json();
    case "html": case "htm": return html();
    case "css": return css();
    case "md": case "markdown": return markdown();
    case "sh": case "bash": case "zsh": return StreamLanguage.define(shell);
    case "toml": return StreamLanguage.define(toml);
    case "yml": case "yaml": return StreamLanguage.define(yaml);
    default: return [];
  }
}
