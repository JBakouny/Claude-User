import test from "node:test";
import assert from "node:assert/strict";
import { buildMemoryRequest, buildRequest, readStream, recentHistory } from "../supabase/functions/generate/context.mjs";
test("only selected source, instructions and supplied turns go into Messages", () => {
  const payload = buildRequest(
    { instructions: "Formal", owner_id: "private-owner" },
    {
      kind: "text",
      source: "Source",
      instructions: "Arabic",
      email: "private@example.org",
    },
    [{ prompt: "past", output: "draft" }],
    "revise",
    "model",
  );
  assert.deepEqual(
    payload.messages.map((m) => m.role),
    ["user", "assistant", "user"],
  );
  assert.match(payload.system, /Formal\n\nArabic/);
  assert.equal(
    payload.messages[0].content[0].text,
    "Reference document:\nSource",
  );
  assert.doesNotMatch(JSON.stringify(payload), /private-owner|private@example/);
});
test("PDF is supplied as a native document block", () => {
  const p = buildRequest(
    {},
    { kind: "pdf", source: "YQ==" },
    [],
    "summarize",
    "model",
  );
  assert.equal(p.messages[0].content[0].source.media_type, "application/pdf");
});
test("document-free chat includes only its prompt, supplied history and optional project instructions", () => {
  const personal = buildRequest(null, null, [], "Hello", "model");
  assert.deepEqual(personal.messages, [
    { role: "user", content: [{ type: "text", text: "Hello" }] },
  ]);
  assert.doesNotMatch(personal.system, /document/i);
  const project = buildRequest(
    { instructions: "Write in French." },
    null,
    [{ prompt: "Hello", output: "Bonjour" }],
    "Continue",
    "model",
  );
  assert.match(project.system, /Write in French/);
  assert.deepEqual(project.messages.slice(1), [
    { role: "assistant", content: "Bonjour" },
    { role: "user", content: "Continue" },
  ]);
});
test("memory is added as background and left out when empty", () => {
  const on = buildRequest(null, null, [], "Hi", "model", "Prefers Arabic");
  assert.match(on.system, /<memory>\nPrefers Arabic\n<\/memory>/);
  assert.doesNotMatch(buildRequest(null, null, [], "Hi", "model", " ").system, /memory/);
});
test("history keeps the newest replies within its budget, in order", () => {
  const turn = (n, size = 1) => ({ prompt: "p" + n, output: "x".repeat(size) });
  const many = Array.from({ length: 14 }, (_, i) => turn(i));
  assert.deepEqual(recentHistory(many).map((t) => t.prompt), ["p9","p8","p7","p6","p5","p4","p3","p2","p1","p0"]);
  assert.deepEqual(recentHistory([turn(0, 70000), turn(1)]).map((t) => t.prompt), ["p0"]);
  assert.deepEqual(recentHistory([turn(0, 0), turn(1)]).map((t) => t.prompt), ["p1"]);
});
test("memory requests stay within budget and prefer recent conversations", () => {
  const docs = Array.from({ length: 5 }, (_, i) => ({ title: "D" + i, source: "d".repeat(120000) }));
  const turns = Array.from({ length: 60 }, (_, i) => ({ prompt: "turn" + i + ".", output: "o".repeat(5000) }));
  const text = buildMemoryRequest("Old note", docs, turns, "model").messages[0].content;
  assert.ok(text.length < 125000);
  assert.match(text, /Old note/);
  assert.match(text, /turn0\./);
  assert.doesNotMatch(text, /turn59\./);
});
test("reply streams survive split chunks and report incomplete replies", async () => {
  const event = (e) => "event: x\ndata: " + JSON.stringify(e) + "\n\n";
  const full = event({ type: "content_block_start", content_block: { type: "text" } }) +
    event({ type: "content_block_delta", delta: { type: "text_delta", text: "مرحبا" } }) +
    event({ type: "content_block_delta", delta: { type: "text_delta", text: " é" } }) +
    event({ type: "message_delta", delta: { stop_reason: "max_tokens" } }) + event({ type: "message_stop" });
  const chunks = async function* (text) { for (const byte of new TextEncoder().encode(text)) yield Uint8Array.of(byte); };
  const seen = [];
  assert.deepEqual(await readStream(chunks(full), (t) => seen.push(t)), { output: "مرحبا é", stop: "max_tokens" });
  assert.deepEqual(seen, ["مرحبا", " é"]);
  await assert.rejects(readStream(chunks(full.slice(0, -40)), () => {}), /Claude stopped/);
  await assert.rejects(readStream(chunks(event({ type: "error", error: {} })), () => {}), /Claude stopped/);
});
