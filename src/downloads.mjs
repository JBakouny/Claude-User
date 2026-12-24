import { fileStem } from "./formats.mjs";

const mime = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  md: "text/markdown;charset=utf-8",
  txt: "text/plain;charset=utf-8",
};

function download(bytes, stem, extension) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([bytes], { type: mime[extension] }));
  link.download = stem + "." + extension;
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
}

// Print only the sanitized answer, never the prompt, sidebar or previous messages.
function printReply(answer, title) {
  const page = answer.cloneNode(true);
  page.className = "print-target";
  const previous = document.title;
  const clean = () => {
    document.title = previous;
    page.remove();
    document.body.classList.remove("printing");
    window.removeEventListener("afterprint", clean);
  };
  document.body.append(page);
  document.body.classList.add("printing");
  window.addEventListener("afterprint", clean);
  document.title = title;
  try { window.print(); }
  finally { clean(); }
}

// Footnote numbers are drawn by the page, so write them into the text while it is read.
function plainText(answer) {
  const marks = [...answer.querySelectorAll("sup[data-note]")],
    notes = [...answer.querySelectorAll(".notes > li")];
  marks.forEach((m) => (m.textContent = "[" + m.dataset.note + "]"));
  notes.forEach((li, i) => li.prepend("[" + (i + 1) + "] "));
  const text = answer.innerText;
  marks.forEach((m) => (m.textContent = m.dataset.note));
  notes.forEach((li) => li.firstChild.remove());
  return text;
}

export function replyActions(answer, markdown, title, format, tell) {
  const bar = document.createElement("div");
  bar.className = "actions exports";
  const stem = fileStem(answer.querySelector("h1,h2")?.textContent.trim() || title || "Portal document");
  function button(label, fn, primary = false) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    if (primary) b.className = "primary";
    b.onclick = async () => {
      b.disabled = true;
      try { await fn(); }
      catch (error) { tell(error.message || "Could not export this reply."); }
      finally { b.disabled = false; }
    };
    bar.append(b);
  }
  function office(ext) {
    return async () => {
      tell("Preparing " + stem + "." + ext + "…");
      const { makeWord, makeWorkbook } = await import("./office.mjs");
      const bytes = await (ext === "docx" ? makeWord : makeWorkbook)(markdown);
      download(bytes, stem, ext);
      tell("Download started · " + stem + "." + ext);
    };
  }
  const hasTable = Boolean(answer.querySelector("table"));
  button("Download Word", office("docx"), format === "word");
  if (hasTable) button("Download Excel", office("xlsx"), format === "excel");
  button("Print / Save PDF", () => printReply(answer, stem), format === "pdf");
  button("Download Markdown", () => download(markdown, stem, "md"));
  button("Plain text", () => download(plainText(answer), stem, "txt"));
  button("Copy", async () => {
    await navigator.clipboard.writeText(markdown);
    tell("Copied.");
  });
  if (format === "excel" && !hasTable) {
    const info = document.createElement("span");
    info.textContent = "No table found. Ask Claude for a Markdown table to enable Excel export.";
    bar.append(info);
  }
  return bar;
}
