import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import {
  buildMemoryRequest,
  buildRequest,
  converse,
  historyImages,
  memoryLimit,
  recentHistory,
  validImages,
} from "./context.mjs";
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
const secret = (name: string) => Deno.env.get(name) || "";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const configured = () => secret("ANTHROPIC_API_KEY") && secret("CLAUDE_MODEL");
const staleBefore = () => new Date(Date.now() - 300000).toISOString();
const replyTime = () => AbortSignal.timeout(125000);
async function askClaude(body: any, signal = replyTime()) {
  const upstream = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": secret("ANTHROPIC_API_KEY"),
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!upstream.ok)
    throw Error(
      upstream.status === 429
        ? "Claude usage or rate limit reached."
        : body.tools && upstream.status === 400
          ? "Claude declined the request. Try without web search, or check that it is allowed in the Claude Console."
          : "Claude declined the request. Check the model and workspace balance.",
    );
  return upstream;
}
async function readReply(upstream: Response) {
  const result = await upstream.json();
  const output: string = result.content
    .filter((item: { type: string }) => item.type === "text")
    .map((item: { text: string }) => item.text)
    .join("\n");
  if (!output) throw Error("Claude returned no text.");
  return { output, stop: result.stop_reason };
}
const explain = (e: unknown, fallback: string) =>
  e instanceof Error && e.message.startsWith("Claude") ? e.message : fallback;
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
  const scoped = (query: any, column: string, id: string | null) =>
    id ? query.eq(column, id) : query.is(column, null);
  const memoryRow = (projectId: string | null) =>
    scoped(
      userDb.from("memories").select("id,content,enabled"),
      "project_id",
      projectId,
    ).maybeSingle();
  // Rewrites one memory from the conversations and text sources in its scope.
  async function refreshMemory(input: { project_id?: unknown }) {
    const projectId = (input.project_id ?? null) as string | null;
    if (projectId !== null && !(typeof projectId === "string" && uuid.test(projectId)))
      return reply(400, { error: "Invalid project." });
    if (projectId) {
      const { data } = await userDb.from("projects").select("id").eq("id", projectId).maybeSingle();
      if (!data) return reply(404, { error: "Project unavailable." });
    }
    if (!configured())
      return reply(503, { error: "Owner must configure Claude API access." });
    const turnsFrom = (parent: string) =>
      scoped(
        userDb
          .from("turns")
          .select(`prompt,output,created_at,${parent}!inner(project_id)`)
          .in("status", ["complete", "truncated"]),
        parent + ".project_id",
        projectId,
      )
        .order("created_at", { ascending: false })
        .limit(60);
    const none = Promise.resolve({ data: [], error: null });
    const [chats, threads, sources] = await Promise.all([
      turnsFrom("chats"),
      projectId ? turnsFrom("documents") : none,
      projectId
        ? userDb
            .from("documents")
            .select("title,source")
            .eq("project_id", projectId)
            .eq("kind", "text")
            .neq("source", "")
            .order("created_at", { ascending: false })
            .limit(40)
        : none,
    ]);
    if (chats.error || threads.error || sources.error)
      return reply(500, { error: "Could not load the work to remember." });
    const turns = [...chats.data, ...threads.data].sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
    if (!turns.length && !sources.data.length)
      return reply(400, { error: "There is nothing to remember here yet." });
    const admin = createClient(url, secret("SUPABASE_SERVICE_ROLE_KEY"));
    await admin
      .from("memories")
      .upsert(
        { owner_id: user!.id, project_id: projectId },
        { onConflict: "owner_id,project_id", ignoreDuplicates: true },
      );
    const { data: row } = await scoped(
      admin
        .from("memories")
        .update({ refreshing_at: new Date().toISOString() })
        .eq("owner_id", user!.id)
        .or(`refreshing_at.is.null,refreshing_at.lt.${staleBefore()}`),
      "project_id",
      projectId,
    )
      .select("id,content")
      .maybeSingle();
    if (!row) return reply(409, { error: "This memory is already being updated." });
    try {
      const { output } = await readReply(
        await askClaude(
          buildMemoryRequest(row.content, sources.data, turns, secret("CLAUDE_MODEL")),
        ),
      );
      const content = output.slice(0, memoryLimit);
      await admin
        .from("memories")
        .update({ content, updated_at: new Date().toISOString(), refreshing_at: null })
        .eq("id", row.id)
        .throwOnError();
      return reply(200, { content });
    } catch (e) {
      await admin.from("memories").update({ refreshing_at: null }).eq("id", row.id);
      return reply(502, {
        error: explain(e, "Could not update the memory. The previous version is unchanged."),
      });
    }
  }
  let input;
  try {
    input = await req.json();
  } catch {
    return reply(400, { error: "Invalid request." });
  }
  if (input?.mode === "memory") return refreshMemory(input);
  if (
    !input ||
    typeof input.id !== "string" ||
    !uuid.test(input.id) ||
    (input.document_id != null) === (input.chat_id != null) ||
    typeof (input.document_id ?? input.chat_id) !== "string" ||
    !uuid.test(input.document_id ?? input.chat_id) ||
    typeof input.prompt !== "string" ||
    !input.prompt.trim() ||
    input.prompt.length > 8000 ||
    !validImages(input.images ?? [])
  )
    return reply(400, { error: "Invalid conversation or message." });
  const isDocument = input.document_id != null;
  const parentColumn = isDocument ? "document_id" : "chat_id";
  const parentId = input[parentColumn];
  const parentQuery = isDocument
    ? userDb
        .from("documents")
        .select("project_id,source,kind,instructions,projects(instructions)")
    : userDb.from("chats").select("project_id,projects(instructions)");
  const { data: parent, error: lookupError } = await parentQuery
    .eq("id", parentId)
    .maybeSingle();
  if (lookupError)
    return reply(500, { error: "Could not load the conversation." });
  if (!parent) return reply(404, { error: "Conversation unavailable." });
  if (!configured())
    return reply(503, { error: "Owner must configure Claude API access." });
  const admin = createClient(url, secret("SUPABASE_SERVICE_ROLE_KEY"));
  await admin
    .from("turns")
    .update({ status: "failed" })
    .eq("owner_id", user.id)
    .eq("status", "pending")
    .lt("created_at", staleBefore());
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
    const images: { media_type: string; data: string }[] = input.images ?? [];
    if (images.length)
      await admin
        .from("turn_images")
        .insert(
          images.map(({ media_type, data }, i) => ({
            owner_id: user.id,
            turn_id: input.id,
            position: i + 1,
            media_type,
            data,
          })),
        )
        .throwOnError();
    const { data: previous } = await userDb
      .from("turns")
      .select("id,prompt,output")
      .eq(parentColumn, parentId)
      .in("status", ["complete", "truncated"])
      .order("created_at", { ascending: false })
      .limit(10)
      .throwOnError();
    const history = recentHistory(previous || []);
    // The newest pictures go along again, so that follow-up questions can refer to them.
    const { data: earlier } = await userDb
      .from("turn_images")
      .select("turn_id,media_type,data")
      .in("turn_id", history.map((t: any) => t.id))
      .order("created_at", { ascending: false })
      .order("position")
      .limit(historyImages)
      .throwOnError();
    for (const turn of history as any[])
      turn.images = earlier!.filter((i) => i.turn_id === turn.id);
    // A missing memory never blocks a reply.
    const { data: memory } = await memoryRow(parent.project_id);
    const body = buildRequest(
      parent.projects,
      isDocument ? parent : null,
      history,
      input.prompt,
      secret("CLAUDE_MODEL"),
      memory?.enabled ? memory.content : "",
      { images, webSearch: input.web_search === true },
    );
    const signal = replyTime();
    const ask = (request: unknown) => askClaude(request, signal);
    const save = ({ output, stop }: { output: string; stop: string }) => {
      if (!output) throw Error("Claude returned no text.");
      return finish({
        output,
        status: ["max_tokens", "pause_turn"].includes(stop) ? "truncated" : "complete",
      });
    };
    if (input.stream === true) {
      const encoder = new TextEncoder();
      const { readable, writable } = new TransformStream();
      const writer = writable.getWriter();
      // If the browser goes away, keep reading so the reply is still saved.
      const send = (event: unknown) => {
        writer.write(encoder.encode(JSON.stringify(event) + "\n")).catch(() => {});
      };
      const work = (async () => {
        try {
          await save(
            await converse(body, ask, {
              onText: (text: string) => send({ text }),
              onSearch: (search: string) => send({ search }),
            }),
          );
          send({ done: true });
        } catch (e) {
          await finish({ status: "failed" }).catch(() => {});
          send({
            error: explain(e, "Generation interrupted. Check history before retrying."),
          });
        }
        writer.close().catch(() => {});
      })();
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
      return new Response(readable, {
        headers: { ...headers, "Content-Type": "application/x-ndjson" },
      });
    }
    await save(await converse(body, ask));
    return reply(200, { id: input.id });
  } catch (e) {
    await finish({ status: "failed" }).catch(() => {});
    return reply(502, {
      error: explain(e, "Generation interrupted. Check history before retrying."),
    });
  }
});
