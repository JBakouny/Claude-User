const build = (app) => {
  const common = app + " will create the file from your reply. Return only the finished content in the user's language. No preamble, download links, code to generate a file or enclosing code fence. ";
  const documentLayout = "Use Markdown headings, paragraphs, lists and tables as appropriate. Begin with a single # title.";
  return {
    word: common + "Prepare an editable Word document. " + documentLayout,
    pdf: common + "Prepare a printable document. " + documentLayout,
    excel: common + "Return a # workbook title and one or more Markdown pipe tables, one per sheet. Use column headers, plain decimal numbers for quantities, no formulas and no text outside headings and tables.",
  };
};
const instructions = build("Claude JBakouny Portal");
// Replies saved before the rename carry the earlier wording.
const earlier = build("Folio");

// The same prompt field works for personal, project and document conversations.
export function formatPrompt(text, format) {
  if (!Object.hasOwn(instructions, format)) return text;
  const prompt = instructions[format] + "\n\nUser request:\n" + text;
  if (prompt.length > 8000) {
    throw Error("Shorten your request by " + (prompt.length - 8000) + " characters to include document formatting.");
  }
  return prompt;
}

export function readPrompt(prompt) {
  for (const wording of [instructions, earlier])
    for (const format of Object.keys(wording)) {
      const prefix = wording[format] + "\n\nUser request:\n";
      if (prompt.startsWith(prefix)) return { format, text: prompt.slice(prefix.length) };
    }
  return { format: "chat", text: prompt };
}

export function fileStem(title) {
  const name = Array.from(title.normalize("NFC")
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ").trim()
    .replace(/\.(docx?|pdf|md|txt|xlsx?)$/i, ""))
    .slice(0, 60).join("").replace(/^[. ]+|[. ]+$/g, "");
  if (!name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) return "Portal document";
  return name;
}
