// Text the PDF's built-in Helvetica can draw.
//
// jsPDF's standard fonts speak WinAnsi (Windows-1252): Latin-1 plus a handful
// of typographic marks. A note with an emoji, an arrow or a non-Latin letter
// printed as mojibake instead (2026-12-10 review, WEB-32). Embedding a
// Unicode font would fix it at the price of a few hundred KB in the export
// chunk; for notes a household types, mapping the usual suspects and dropping
// the rest is enough.

/** The characters above U+00FF that Windows-1252 has. */
const CP1252_EXTRAS = new Set(
  "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ".split(""),
);

/** Common characters with a fair WinAnsi stand-in. */
const STAND_INS: Record<string, string> = {
  "→": "->",
  "←": "<-",
  "⇒": "=>",
  "≈": "~",
  "≤": "<=",
  "≥": ">=",
  "×": "x",
  "✓": "v",
  " ": " ",
};

/** `text` with every character Helvetica cannot draw replaced or removed. */
export function winAnsiText(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFC")) {
    const code = ch.codePointAt(0) ?? 0;
    if (STAND_INS[ch] !== undefined) out += STAND_INS[ch];
    else if (code <= 0xff || CP1252_EXTRAS.has(ch)) out += ch;
    // Anything else (emoji, CJK, variation selectors) is dropped.
  }
  return out.replace(/ {2,}/g, " ").trim();
}
