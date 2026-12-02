import { StreamLanguage } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { cssLanguage } from "@codemirror/lang-css";
import { htmlLanguage } from "@codemirror/lang-html";
import { javascriptLanguage, jsxLanguage, tsxLanguage, typescriptLanguage } from "@codemirror/lang-javascript";
import { jsonLanguage } from "@codemirror/lang-json";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { pythonLanguage } from "@codemirror/lang-python";
import { c, cpp, java, csharp, kotlin } from "@codemirror/legacy-modes/mode/clike";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { go } from "@codemirror/legacy-modes/mode/go";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { rust } from "@codemirror/legacy-modes/mode/rust";
import { standardSQL } from "@codemirror/legacy-modes/mode/sql";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { xml } from "@codemirror/legacy-modes/mode/xml";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { yaml } from "@codemirror/legacy-modes/mode/yaml";
import { extensionOf } from "./file-kind";

export function sourceLanguage(path: string): Extension {
  if (/(^|\/)Dockerfile$/i.test(path)) return StreamLanguage.define(dockerFile);
  switch (extensionOf(path)) {
    case "js": case "mjs": case "cjs": return javascriptLanguage;
    case "jsx": return jsxLanguage;
    case "ts": case "mts": case "cts": return typescriptLanguage;
    case "tsx": return tsxLanguage;
    case "py": case "pyi": return pythonLanguage;
    case "json": case "jsonc": return jsonLanguage;
    case "html": case "htm": return htmlLanguage;
    case "css": return cssLanguage;
    case "md": case "markdown": return markdownLanguage;
    case "sh": case "bash": case "zsh": return StreamLanguage.define(shell);
    case "toml": return StreamLanguage.define(toml);
    case "yml": case "yaml": return StreamLanguage.define(yaml);
    case "c": case "h": return StreamLanguage.define(c);
    case "cc": case "cpp": case "cxx": case "hpp": return StreamLanguage.define(cpp);
    case "cs": return StreamLanguage.define(csharp);
    case "go": return StreamLanguage.define(go);
    case "java": return StreamLanguage.define(java);
    case "kt": case "kts": return StreamLanguage.define(kotlin);
    case "rb": return StreamLanguage.define(ruby);
    case "rs": return StreamLanguage.define(rust);
    case "sql": return StreamLanguage.define(standardSQL);
    case "swift": return StreamLanguage.define(swift);
    case "xml": case "svg": return StreamLanguage.define(xml);
    default: return [];
  }
}
