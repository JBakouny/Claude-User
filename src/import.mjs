import JSZip from "jszip";

const limit = { title: 160, description: 2000, instructions: 8000, memory: 16000, source: 120000 };
const clean = (value) => (typeof value === "string" ? value.replaceAll("\u0000", "").trim() : "");
const cut = (value, size) => Array.from(clean(value)).slice(0, size).join("").slice(0, size);

function messageText(message) {
  const blocks = Array.isArray(message.content)
    ? message.content.filter((b) => b?.type === "text").map((b) => clean(b.text)).filter(Boolean).join("\n\n")
    : "";
  const files = (message.attachments || [])
    .filter((a) => clean(a?.extracted_content))
    .map((a) => `[Attachment: ${clean(a.file_name) || "file"}]\n${clean(a.extracted_content)}`);
  return [blocks || clean(message.text), ...files].filter(Boolean).join("\n\n");
}

// Pair each user message with the reply after it. Consecutive messages from one side are joined.
function pairs(messages) {
  const turns = [];
  for (const m of messages) {
    const text = messageText(m);
    if (!text) continue;
    const last = turns.at(-1);
    if (m.sender === "human") {
      if (last && !last.output) last.prompt += "\n\n" + text;
      else turns.push({ prompt: text, output: "", created_at: m.created_at || null });
    } else if (last) last.output += (last.output && "\n\n") + text;
    else turns.push({ prompt: "(Conversation started by Claude)", output: text, created_at: m.created_at || null });
  }
  for (const t of turns) t.prompt = t.prompt.slice(0, limit.source);
  return turns;
}

function conversation(item) {
  const created = item.created_at || item.updated_at || null;
  const title = cut(item.name, limit.title) || "Untitled chat";
  return {
    key: clean(item.uuid).slice(0, 100) || cut(`${created}|${title}`, 100),
    title,
    project: item.project_uuid || item.project?.uuid || null,
    created,
    date: clean(item.updated_at || created).slice(0, 10),
    turns: pairs(item.chat_messages),
  };
}

// The export has no published schema, so recognize records by shape instead of file name.
export function readRecords(values) {
  const result = { projects: [], chats: [], personalMemory: "" };
  const memories = {};
  for (const value of values)
    for (const item of Array.isArray(value) ? value : [value]) {
      if (!item || typeof item !== "object") continue;
      if (Array.isArray(item.chat_messages)) {
        const chat = conversation(item);
        if (chat.turns.length) result.chats.push(chat);
      } else if ("project_memories" in item || "conversations_memory" in item) {
        result.personalMemory ||= cut(item.conversations_memory, limit.memory);
        for (const [id, text] of Object.entries(item.project_memories || {}))
          if (clean(text)) memories[id] = cut(text, limit.memory);
      } else if (clean(item.name) && ("prompt_template" in item || Array.isArray(item.docs))) {
        if (item.is_starter_project) continue;
        result.projects.push({
          id: item.uuid,
          title: cut(item.name, limit.title),
          description: cut(item.description, limit.description),
          instructions: cut(item.prompt_template, limit.instructions),
          shortened: clean(item.prompt_template).length > limit.instructions,
          docs: (item.docs || [])
            .filter((d) => clean(d?.content))
            .map((d) => ({ title: cut(d.filename, limit.title) || "Untitled", source: clean(d.content).slice(0, limit.source) })),
        });
      }
    }
  for (const p of result.projects) p.memory = memories[p.id] || "";
  // Titles identify files when the same export is imported twice, so make them distinct.
  for (const list of result.projects.map((p) => p.docs)) {
    const seen = new Map();
    for (const item of list) {
      const n = (seen.get(item.title) || 0) + 1;
      seen.set(item.title, n);
      if (n > 1) item.title = `${item.title} (${n})`;
    }
  }
  result.chats.sort((a, b) => b.date.localeCompare(a.date));
  if (!result.projects.length && !result.chats.length && !result.personalMemory)
    throw Error("No Claude projects, chats or memory found in this file.");
  return result;
}

export async function readExport(files) {
  const values = [];
  const parse = (name, text) => {
    try { values.push(JSON.parse(text)); }
    catch { throw Error(name + " is not valid JSON."); }
  };
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      const zip = await JSZip.loadAsync(await file.arrayBuffer()).catch(() => {
        throw Error("Cannot open " + file.name + ".");
      });
      for (const entry of zip.file(/\.json$/i)) parse(entry.name, await entry.async("string"));
    } else if (/\.json$/i.test(file.name)) parse(file.name, await file.text());
    else throw Error("Choose the ZIP or JSON files from your Claude export.");
  }
  return readRecords(values);
}

// Add imported notes once, without replacing what is already there.
export function mergeMemory(current, incoming) {
  const a = clean(current), b = clean(incoming);
  if (!b || a.includes(b)) return a;
  const merged = a ? a + "\n\n" + b : b;
  if (merged.length > limit.memory)
    throw Error("The combined memory is over 16,000 characters. Shorten the existing memory first.");
  return merged;
}
