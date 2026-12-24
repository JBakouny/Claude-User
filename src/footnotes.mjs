import { Marked } from "marked";

// Markdown with footnotes: [^label] in the text and "[^label]: note" on its own line.
const definition =
  /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?![ \t]*(?:\n|$)|[ \t]*\[\^[^\]\s]+\]:|#{1,6} )[^\n]+|\n(?:[ \t]*\n)+(?:\t| {2,})[^\n]+)*)(?:\n+|$)/;
const escape = (text) => text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

const md = new Marked({
  extensions: [
    {
      name: "footnoteText",
      level: "block",
      start: (src) => src.match(/\n {0,3}\[\^[^\]\s]+\]:/)?.index,
      tokenizer(src) {
        const found = definition.exec(src);
        if (!found) return;
        const text = found[2].replace(/\s*\n\s*/g, " ").trim();
        return { type: "footnoteText", raw: found[0], label: found[1], note: this.lexer.inlineTokens(text) };
      },
      renderer: () => "",
    },
    {
      name: "footnote",
      level: "inline",
      start: (src) => src.indexOf("[^"),
      tokenizer(src) {
        const found = /^\[\^([^\]\s]+)\]/.exec(src);
        if (found) return { type: "footnote", raw: found[0], label: found[1] };
      },
      renderer: (t) => (t.number ? `<sup data-note="${t.number}">${t.number}</sup>` : t.hidden ? "" : escape(t.raw)),
    },
  ],
});

/**
 * Notes are numbered by first use. A marker without a note stays as written,
 * or is hidden while the reply is still arriving.
 */
export function parse(markdown, live = false) {
  const tokens = md.lexer(markdown),
    texts = new Map(),
    numbers = new Map(),
    notes = [];
  md.walkTokens(tokens, (t) => {
    if (t.type === "footnoteText" && !texts.has(t.label)) texts.set(t.label, t.note);
  });
  md.walkTokens(tokens, (t) => {
    if (t.type !== "footnote") return;
    t.hidden = live;
    if (!texts.has(t.label)) return;
    t.first = !numbers.has(t.label);
    if (t.first) numbers.set(t.label, notes.push(texts.get(t.label)));
    t.number = numbers.get(t.label);
  });
  return { tokens, notes, walk: (visit) => md.walkTokens(tokens, visit) };
}

export function toHtml(markdown, live) {
  const { tokens, notes } = parse(markdown, live);
  const parser = new md.Parser(md.defaults);
  return {
    html: md.parser(tokens).replaceAll("</sup><sup data-note", "</sup><sup>, </sup><sup data-note"),
    notes: notes.map((note) => parser.parseInline(note)),
  };
}
