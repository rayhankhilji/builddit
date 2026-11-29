/** Escaping helpers shared by HTML / XML / Markdown renderers. */

const HTML_ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => HTML_ESC[c]);
}

/**
 * Remove characters that are illegal in XML 1.0 (C0 controls except tab/LF/CR,
 * lone surrogates, U+FFFE/U+FFFF).
 */
export function stripInvalidXml(s: string): string {
  return String(s).replace(
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    "",
  );
}

export function escapeXml(s: string): string {
  return stripInvalidXml(s).replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&apos;",
  );
}

/** Content for a CDATA section: split any `]]>` so it cannot terminate early. */
export function cdata(s: string): string {
  return `<![CDATA[${stripInvalidXml(s).replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
}

/** Escape text for inline Markdown (GitHub flavored), neutralizing HTML too. */
export function escapeMd(s: string): string {
  return String(s)
    .replace(/[\\`*_{}\[\]()#+!|~>]/g, (c) => `\\${c}`)
    .replace(/</g, "&lt;")
    .replace(/\r?\n/g, " ");
}

/** Make text safe for a Markdown table cell. */
export function mdCell(s: string): string {
  return escapeMd(s);
}

/**
 * Fenced code block that cannot be broken out of: the fence is longer than any
 * run of backticks in the content.
 */
export function mdFence(s: string, lang = ""): string {
  const longest = Math.max(2, ...Array.from(String(s).matchAll(/`+/g), (m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${lang}\n${s}\n${fence}`;
}
