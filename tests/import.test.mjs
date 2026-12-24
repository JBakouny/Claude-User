import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { mergeMemory, readExport } from "../src/import.mjs";

const conversations = [
  {
    uuid: "c1", name: "", created_at: "2026-01-02T00:00:00Z", project_uuid: "p1",
    chat_messages: [
      { sender: "human", text: "One", created_at: "2026-01-02T00:00:00Z" },
      { sender: "human", content: [{ type: "text", text: "Two" }], attachments: [{ file_name: "a.txt", extracted_content: "Body" }] },
      { sender: "assistant", text: "flat", content: [{ type: "text", text: "Reply" }, { type: "tool_use", name: "x" }] },
      { sender: "human", text: "Unanswered" },
    ],
  },
  { uuid: "c2", name: "Empty", chat_messages: [] },
];
const projects = [
  { uuid: "p1", name: "مشروع", description: "d", prompt_template: "rules", docs: [{ filename: "n.md", content: "A" }, { filename: "n.md", content: "B" }] },
  { uuid: "p2", name: "Starter", is_starter_project: true, prompt_template: "" },
];
const memories = [{ conversations_memory: "Personal", project_memories: { p1: "Project notes" } }];
const file = (name, data) => new File([data], name);

test("a Claude export becomes projects, paired chats and memories, from ZIP or JSON", async () => {
  const zip = new JSZip();
  zip.file("data/conversations.json", JSON.stringify(conversations));
  zip.file("data/projects/p1.json", JSON.stringify(projects[0]));
  zip.file("data/memories.json", JSON.stringify(memories));
  const fromZip = await readExport([file("export.zip", await zip.generateAsync({ type: "uint8array" }))]);
  const fromJson = await readExport([
    file("a.json", JSON.stringify(conversations)), file("b.json", JSON.stringify(projects)), file("c.json", JSON.stringify(memories)),
  ]);
  assert.deepEqual(fromZip, fromJson);
  const [p] = fromZip.projects;
  assert.equal(fromZip.projects.length, 1);
  assert.equal(p.memory, "Project notes");
  assert.deepEqual(p.docs.map((d) => d.title), ["n.md", "n.md (2)"]);
  assert.equal(fromZip.personalMemory, "Personal");
  assert.equal(fromZip.chats.length, 1);
  assert.equal(fromZip.chats[0].title, "Untitled chat");
  assert.equal(fromZip.chats[0].project, "p1");
  assert.deepEqual(fromZip.chats[0].turns.map((t) => [t.prompt, t.output]), [
    ["One\n\nTwo\n\n[Attachment: a.txt]\nBody", "Reply"], ["Unanswered", ""],
  ]);
});

test("unrelated files are refused and memory merges once", async () => {
  await assert.rejects(readExport([file("x.json", "{\"a\":1}")]), /No Claude projects/);
  await assert.rejects(readExport([file("x.json", "nope")]), /not valid JSON/);
  await assert.rejects(readExport([file("x.pdf", "")]), /ZIP or JSON/);
  assert.equal(mergeMemory("A", "B"), "A\n\nB");
  assert.equal(mergeMemory("A\n\nB", "B"), "A\n\nB");
  assert.throws(() => mergeMemory("a".repeat(10000), "b".repeat(10000)), /16,000/);
});
