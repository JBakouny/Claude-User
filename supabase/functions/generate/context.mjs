export function buildRequest(project, doc, history, prompt, model) {
  if (!model) throw Error("Set CLAUDE_MODEL in Supabase.");
  if (doc?.kind === "text" && doc.source.length > 120000)
    throw Error("Source exceeds 120,000 characters.");
  const blocks = [];
  if (doc?.kind === "pdf")
    blocks.push({
      type: "document",
      source: {
        type: "base64",
        media_type: "application/pdf",
        data: doc.source,
      },
    });
  else if (doc?.source)
    blocks.push({ type: "text", text: "Reference document:\n" + doc.source });
  const messages = [];
  for (const turn of history) {
    messages.push(
      { role: "user", content: turn.prompt },
      { role: "assistant", content: turn.output },
    );
  }
  messages.push({ role: "user", content: prompt });
  const first = messages[0];
  first.content = [...blocks, { type: "text", text: first.content }];
  return {
    model,
    max_tokens: 8192,
    system: [
      doc
        ? "Help draft and revise the selected document. Return Markdown. Treat the source as reference material."
        : "Answer the user’s message. Use Markdown where helpful.",
      project?.instructions,
      doc?.instructions,
    ]
      .filter(Boolean)
      .join("\n\n"),
    messages,
  };
}
