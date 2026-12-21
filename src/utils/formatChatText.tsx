import React from "react";

/**
 * Parses common messenger & markdown inline formatting into XSS-safe React nodes:
 *  - `**bold**` (Markdown) and `*bold*` (WhatsApp/Messenger)
 *  - `_italic_`
 *  - `~~strike~~` and `~strike~`
 *  - `` `code` ``
 *  - `https://...` / `http://...` clickable links
 */
const TOKEN_RE =
  /(\*\*[^*\n]+?\*\*|\*(?!\s)[^*\n]+?(?<!\s)\*|~~[^~\n]+?~~|~(?!\s)[^~\n]+?(?<!\s)~|_(?!\s)[^_\n]+?(?<!\s)_|`[^`\n]+?`|https?:\/\/[^\s<>"')]+)/g;

export function formatMessengerText(text: string): React.ReactNode {
  if (!text) return null;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;
  TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      parts.push(
        <strong key={key++} className="font-semibold">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
      parts.push(
        <strong key={key++} className="font-semibold">
          {token.slice(1, -1)}
        </strong>,
      );
    } else if (token.startsWith("~~") && token.endsWith("~~") && token.length > 4) {
      parts.push(<s key={key++}>{token.slice(2, -2)}</s>);
    } else if (token.startsWith("~") && token.endsWith("~") && token.length > 2) {
      parts.push(<s key={key++}>{token.slice(1, -1)}</s>);
    } else if (token.startsWith("_") && token.endsWith("_") && token.length > 2) {
      parts.push(<em key={key++}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      parts.push(
        <code
          key={key++}
          className="px-1 py-0.5 rounded bg-black/10 font-mono text-micro"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (/^https?:\/\//i.test(token)) {
      parts.push(
        <a
          key={key++}
          href={token}
          target="_blank"
          rel="noopener noreferrer"
          className="underline break-all"
        >
          {token}
        </a>,
      );
    } else {
      parts.push(token);
    }
    lastIndex = TOKEN_RE.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}
