import test from "node:test";
import assert from "node:assert/strict";
import { buildMemoryRequest, buildRequest, converse, recentHistory, validImages } from "../supabase/functions/generate/context.mjs";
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
const event = (e) => "event: x\ndata: " + JSON.stringify(e) + "\n\n";
const block = (index, start, ...deltas) =>
  event({ type: "content_block_start", index, content_block: start }) +
  deltas.map((delta) => event({ type: "content_block_delta", index, delta })).join("") +
  event({ type: "content_block_stop", index });
const text = (index, words, ...citations) =>
  block(index, { type: "text", text: "" }, ...citations.map((citation) => ({ type: "citations_delta", citation })),
    ...words.map((t) => ({ type: "text_delta", text: t })));
const end = (stop_reason) => event({ type: "message_delta", delta: { stop_reason } }) + event({ type: "message_stop" });
const upstream = (stream) => ({ body: (async function* () { for (const byte of new TextEncoder().encode(stream)) yield Uint8Array.of(byte); })() });
const web = (url, title) => ({ type: "web_search_result_location", url, title, encrypted_index: "x", cited_text: "…" });

test("reply streams survive split chunks and report incomplete replies", async () => {
  const full = text(0, ["مرحبا", " é"]) + end("max_tokens");
  const seen = [];
  assert.deepEqual(await converse({ messages: [] }, async () => upstream(full), { onText: (t) => seen.push(t) }), { output: "مرحبا é", stop: "max_tokens" });
  assert.deepEqual(seen, ["مرحبا", " é"]);
  await assert.rejects(converse({ messages: [] }, async () => upstream(full.slice(0, -40))), /Claude stopped/);
  await assert.rejects(converse({ messages: [] }, async () => upstream(event({ type: "error", error: {} }))), /Claude stopped/);
});
test("web replies keep sentences whole, cite sources once and continue after a pause", async () => {
  const search = (index, query) =>
    block(index, { type: "server_tool_use", id: "s" + index, name: "web_search", input: {} }, { type: "input_json_delta", partial_json: '{"query":' }, { type: "input_json_delta", partial_json: JSON.stringify(query) + "}" });
  const a = web("https://a.example/x_(y)", "A *star* [title]\nnext"), b = web("https://b.example/?q=1&r=2", null);
  const rounds = [
    block(0, { type: "thinking", thinking: "", signature: "" }, { type: "signature_delta", signature: "sig" }) + text(1, ["Let me look."]) + search(2, "عماد") + end("pause_turn"),
    block(0, { type: "web_search_tool_result", tool_use_id: "s2", content: [] }) + text(1, ["It is "]) + text(2, ["true "], a, a, b) + text(3, ["and"]) + text(4, [" old"], a, web("javascript:alert(1)", "bad")) + text(5, ["."]) + end("end_turn"),
  ];
  const asked = [], searches = [];
  let streamed = "";
  const { output, stop } = await converse({ model: "m", messages: [{ role: "user", content: "?" }] }, async (r) => { asked.push(structuredClone(r)); return upstream(rounds.shift()); },
    { onText: (t) => (streamed += t), onSearch: (q) => searches.push(q) });
  assert.equal(output, "Let me look.\n\nIt is true[^web-1][^web-2] and old[^web-1].\n\n[^web-1]: A \\*star\\* \\[title\\] next. <https://a.example/x_(y)>\n[^web-2]: b.example. <https://b.example/?q=1&r=2>");
  assert.equal(streamed, output);
  assert.equal(stop, "end_turn");
  assert.deepEqual(searches, ["عماد"]);
  assert.deepEqual(asked[1].messages[1], { role: "assistant", content: [
    { type: "thinking", thinking: "", signature: "sig" }, { type: "text", text: "Let me look." },
    { type: "server_tool_use", id: "s2", name: "web_search", input: { query: "عماد" } }] });
  let calls = 0;
  const long = await converse({ messages: [] }, async () => upstream(text(0, ["."]) + end(++calls < 12 ? "pause_turn" : "end_turn")));
  assert.deepEqual([calls, long.stop], [12, "end_turn"]);
});
test("web search is only offered when it is on, without a search limit", () => {
  assert.equal(buildRequest(null, null, [], "Hi", "m").tools, undefined);
  const on = buildRequest(null, null, [{ prompt: "p", output: "x[^web-1]\n\n[^web-1]: T" }], "Hi", "m", "", { webSearch: true });
  assert.deepEqual(on.tools, [{ type: "web_search_20250305", name: "web_search" }]);
  assert.equal(on.messages[1].content, "x[^source-1]\n\n[^source-1]: T");
});
test("pictures go before their own message and are validated", () => {
  const picture = { media_type: "image/png", data: "YQ==" };
  const { messages } = buildRequest(null, { kind: "text", source: "S" }, [{ prompt: "old", output: "o", images: [picture] }], "new", "m", "", { images: [picture, picture] });
  assert.deepEqual(messages[0].content.map((c) => c.type), ["text", "image", "text"]);
  assert.deepEqual(messages[2].content.map((c) => c.type), ["image", "image", "text"]);
  assert.deepEqual(messages[2].content[0].source, { type: "base64", ...picture });
  assert.ok(validImages([]) && validImages([picture]));
  for (const bad of [null, {}, Array(5).fill(picture), [{ ...picture, media_type: "image/svg+xml" }], [{ ...picture, data: "a b" }], [{ ...picture, data: "A".repeat(2000001) }], [null]])
    assert.ok(!validImages(bad));
});
