import test from "node:test";
import assert from "node:assert/strict";
import { buildRequest } from "../supabase/functions/generate/context.mjs";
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
