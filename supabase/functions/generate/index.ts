import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { buildRequest } from "./context.mjs";
const secret = (name: string) => Deno.env.get(name) || "";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
Deno.serve(async (req) => {
  const origin = secret("SITE_ORIGIN");
  const headers = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers":
      "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
  };
  const reply = (status: number, data: unknown) =>
    Response.json(data, { status, headers });
  if (!origin || req.headers.get("origin") !== origin)
    return reply(403, { error: "Origin denied." });
  if (req.method === "OPTIONS")
    return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply(405, { error: "POST required." });
  const bearer = req.headers.get("authorization") || "";
  if (!bearer.startsWith("Bearer "))
    return reply(401, { error: "Sign in again." });
  const url = secret("SUPABASE_URL");
  const userDb = createClient(url, secret("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: bearer } },
  });
  const {
    data: { user },
  } = await userDb.auth.getUser(bearer.slice(7));
  if (!user) return reply(401, { error: "Session expired." });
  const { data: member } = await userDb
    .from("workroom_members")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!member)
    return reply(403, { error: "Workspace access has not been granted." });
  let input;
  try {
    input = await req.json();
  } catch {
    return reply(400, { error: "Invalid request." });
  }
  if (
    !input ||
    typeof input.id !== "string" ||
    !uuid.test(input.id) ||
    (input.document_id != null) === (input.chat_id != null) ||
    typeof (input.document_id ?? input.chat_id) !== "string" ||
    !uuid.test(input.document_id ?? input.chat_id) ||
    typeof input.prompt !== "string" ||
    !input.prompt.trim() ||
    input.prompt.length > 8000
  )
    return reply(400, { error: "Invalid conversation or message." });
  const isDocument = input.document_id != null;
  const parentColumn = isDocument ? "document_id" : "chat_id";
  const parentId = input[parentColumn];
  const parentQuery = isDocument
    ? userDb
        .from("documents")
        .select("source,kind,instructions,projects(instructions)")
    : userDb.from("chats").select("projects(instructions)");
  const { data: parent, error: lookupError } = await parentQuery
    .eq("id", parentId)
    .maybeSingle();
  if (lookupError)
    return reply(500, { error: "Could not load the conversation." });
  if (!parent) return reply(404, { error: "Conversation unavailable." });
  if (!secret("ANTHROPIC_API_KEY") || !secret("CLAUDE_MODEL"))
    return reply(503, { error: "Owner must configure Claude API access." });
  const admin = createClient(url, secret("SUPABASE_SERVICE_ROLE_KEY"));
  await admin
    .from("turns")
    .update({ status: "failed" })
    .eq("owner_id", user.id)
    .eq("status", "pending")
    .lt("created_at", new Date(Date.now() - 300000).toISOString());
  const { error: lock } = await admin.from("turns").insert({
    id: input.id,
    owner_id: user.id,
    [parentColumn]: parentId,
    prompt: input.prompt,
    status: "pending",
  });
  if (lock)
    return reply(409, {
      error:
        "Request already submitted or another reply is in progress. Reopen the conversation.",
    });
  const finish = async (values: Record<string, string>) =>
    admin
      .from("turns")
      .update(values)
      .eq("id", input.id)
      .eq("status", "pending")
      .throwOnError();
  try {
    const { data: previous } = await userDb
      .from("turns")
      .select("prompt,output")
      .eq(parentColumn, parentId)
      .in("status", ["complete", "truncated"])
      .order("created_at", { ascending: false })
      .limit(3)
      .throwOnError();
    const body = buildRequest(
      parent.projects,
      isDocument ? parent : null,
      (previous || []).reverse(),
      input.prompt,
      secret("CLAUDE_MODEL"),
    );
    const upstream = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": secret("ANTHROPIC_API_KEY"),
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(125000),
    });
    if (!upstream.ok)
      throw Error(
        upstream.status === 429
          ? "Claude usage or rate limit reached."
          : "Claude declined the request. Check the model and workspace balance.",
      );
    const result = await upstream.json();
    const output = result.content
      .filter((item: { type: string }) => item.type === "text")
      .map((item: { text: string }) => item.text)
      .join("\n");
    if (!output) throw Error("Claude returned no text.");
    await finish({
      output,
      status: result.stop_reason === "max_tokens" ? "truncated" : "complete",
    });
    return reply(200, { id: input.id });
  } catch (e) {
    await finish({ status: "failed" }).catch(() => {});
    return reply(502, {
      error:
        e instanceof Error && e.message.startsWith("Claude")
          ? e.message
          : "Generation interrupted. Check history before retrying.",
    });
  }
});
