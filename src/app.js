import "./style.css";
import { createClient } from "@supabase/supabase-js";
import { marked } from "marked";
import purify from "dompurify";
import { formatPrompt, readPrompt } from "./formats.mjs";
import { replyActions } from "./downloads.mjs";
const $ = (id) => document.getElementById(id);
const url = import.meta.env.VITE_SUPABASE_URL,
  key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const db =
  url && key
    ? createClient(url, key, {
        auth: { persistSession: false, detectSessionInUrl: false },
      })
    : null;
let projects = [],
  docs = [],
  chats = [],
  chat,
  deleteTarget,
  project,
  doc,
  mode,
  busy = false;
const tell = (text) => {
  $("notice").textContent = text;
};
const node = (tag, text) =>
  Object.assign(document.createElement(tag), { textContent: text });
function action(id, event, fn) {
  $(id).addEventListener(event, (e) => {
    e.preventDefault();
    run(fn);
  });
}
async function run(fn) {
  if (busy) return;
  busy = true;
  document
    .querySelectorAll("main,aside,header,dialog")
    .forEach((el) => (el.inert = true));
  tell("Working…");
  try {
    await fn();
    if ($("notice").textContent === "Working…") tell("");
  } catch (e) {
    tell(e.message || "Request failed.");
    if ($("create").open) $("formError").textContent = e.message;
  } finally {
    busy = false;
    document.querySelectorAll("[inert]").forEach((el) => (el.inert = false));
  }
}
async function rows(q) {
  const { data, error } = await q;
  if (error) throw Error(error.message);
  return data;
}
function signed(on) {
  $("desk").hidden = !on;
  $("login").hidden = on;
  $("logout").hidden = !on;
}
async function enter() {
  const members = await rows(db.from("workroom_members").select("user_id"));
  if (!members.length) {
    await db.auth.signOut();
    throw Error("This login has not been granted workspace access.");
  }
  signed(true);
  await loadProjects();
}
async function loadProjects(selectId) {
  projects = await rows(db.from("projects").select("*").order("created_at"));
  $("projects").replaceChildren();
  for (const p of projects) {
    const b = node("button", p.title);
    b.dataset.id = p.id;
    b.onclick = () => run(() => openProject(p));
    $("projects").append(b);
  }
  await openProject(projects.find((p) => p.id === selectId));
}
async function openProject(p) {
  project = p;
  $("project").hidden = !p;
  $("heading").textContent = p?.title || "Personal chats";
  $("description").textContent = p?.description || "";
  $("description").hidden = !p?.description;
  $("settings").open = false;
  $("personal").setAttribute("aria-current", String(!p));
  for (const b of $("projects").children)
    b.setAttribute("aria-current", String(b.dataset.id === p?.id));
  $("pi").value = p?.instructions || "";
  docs = [];
  chats = [];
  await openThread(null, null);
  $("chats").replaceChildren();
  $("documents").replaceChildren();
  if (p) await loadDocs();
  const query = db
    .from("chats")
    .select("id,title")
    .order("created_at", { ascending: false });
  chats = await rows(
    p ? query.eq("project_id", p.id) : query.is("project_id", null),
  );
  renderChats();
}
function renderChats() {
  $("chats").replaceChildren(
    ...chats.map((c) => {
      const button = node("button", c.title);
      button.setAttribute("aria-current", String(chat?.id === c.id));
      button.onclick = () => run(() => openThread(c, null));
      return button;
    }),
  );
}
async function loadDocs() {
  docs = await rows(
    db
      .from("documents")
      .select("id,title,kind,instructions")
      .eq("project_id", project.id)
      .order("created_at"),
  );
  $("documents").replaceChildren(
    new Option("No document", ""),
    ...docs.map((d) => new Option(d.title, d.id)),
  );
}
function syncFormat() {
  const format = $("format").value;
  const hints = {
    word: "Download the finished reply as an editable Word file (.docx).",
    excel: "Export each table to a separate Excel sheet (.xlsx). Only table data is included.",
    pdf: "Use Print / Save PDF below the reply and select Save as PDF.",
  };
  $("formatHint").textContent = hints[format] || "";
  $("formatHint").hidden = format === "chat";
  $("send").textContent = format === "chat" ? "Send ↑" : "Create ↑";
}
$("format").addEventListener("change", syncFormat);
async function openThread(c, d) {
  chat = c;
  doc = d;
  $("threadTitle").textContent = d?.title || c?.title || "Start a conversation";
  $("contextLabel").textContent = d
    ? "Using this document"
    : project
      ? "Project chat"
      : "Personal chat";
  $("prompt").placeholder = d
    ? "Ask about this document…"
    : "What would you like to work on?";
  $("document").hidden = !d;
  $("document").open = false;
  $("documents").value = d?.id || "";
  $("di").value = d?.instructions || "";
  $("source").textContent = d
    ? "Source: " + d.title + " · " + (d.kind === "pdf" ? "PDF" : "text")
    : "";
  $("history").replaceChildren();
  $("prompt").value = "";
  $("format").value = "chat";
  syncFormat();
  renderChats();
  if (c || d) await history();
}
async function history() {
  const turns = await rows(
    db
      .from("turns")
      .select("prompt,output,status")
      .eq(doc ? "document_id" : "chat_id", doc?.id || chat.id)
      .order("created_at"),
  );
  $("history").replaceChildren();
  for (const t of turns) {
    const request = readPrompt(t.prompt);
    const a = node("article", ""),
      q = node("p", request.text);
    q.dir = "auto";
    q.className = "ask";
    a.append(q);
    if (t.output) {
      const out = node("div", "");
      out.className = "answer";
      out.dir = "auto";
      out.innerHTML = purify.sanitize(marked.parse(t.output), {
        ALLOWED_TAGS: [
          "p",
          "b",
          "strong",
          "i",
          "em",
          "code",
          "pre",
          "ul",
          "li",
          "ol",
          "table",
          "thead",
          "tbody",
          "tr",
          "td",
          "th",
          "blockquote",
          "hr",
          "br",
          "h1",
          "h2",
          "h3",
          "h4",
          "h5",
          "h6",
          "del",
        ],
        ALLOWED_ATTR: [],
      });
      a.append(out);
      if (t.status === "truncated")
        a.append(node("p", "Output limit reached. Ask Claude to continue."));
      a.append(replyActions(out, t.output, doc?.title || chat?.title, request.format, tell));
    } else
      a.append(
        node(
          "p",
          t.status === "pending"
            ? "Generation in progress. Refresh to check."
            : "Generation interrupted.",
        ),
      );
    $("history").append(a);
  }
}
function modal(type) {
  mode = type;
  $("createForm").reset();
  $("formError").textContent = "";
  $("upload").hidden = type !== "doc";
  $("descriptionField").hidden = type === "doc";
  $("instructionsField").hidden = type === "edit";
  $("modalTitle").textContent =
    type === "edit"
      ? "Edit project details"
      : type === "project"
        ? "New project"
        : "Add document";
  $("submitItem").textContent = type === "edit" ? "Save changes" : "Create";
  if (type === "edit") {
    $("title").value = project.title;
    $("projectDescription").value = project.description;
  }
  $("create").showModal();
}
action("sign", "submit", async () => {
  if (!db) throw Error("Configure Supabase before signing in.");
  await rows(
    db.auth.signInWithPassword({
      email: $("email").value.trim(),
      password: $("password").value,
    }),
  );
  $("password").value = "";
  await enter();
});
action("logout", "click", async () => {
  await db.auth.signOut({ scope: "local" });
  location.reload();
});
action("personal", "click", () => openProject(null));
action("newChat", "click", () => openThread(null, null));
$("editProject").onclick = () => modal("edit");
$("deleteProject").onclick = () => {
  deleteTarget = project.id;
  $("removeDescription").textContent =
    "Permanently delete “" +
    project.title +
    "” and all its chats, documents, and saved replies? This cannot be undone.";
  $("remove").showModal();
  $("keepProject").focus();
};
$("keepProject").onclick = () => $("remove").close();
$("remove").addEventListener("close", () => {
  deleteTarget = null;
});
action("confirmDelete", "click", async () => {
  if (!$("remove").open || !deleteTarget || deleteTarget !== project?.id)
    return;
  const id = deleteTarget;
  $("remove").close();
  await rows(db.from("projects").delete().eq("id", id).select("id").single());
  await loadProjects();
  tell("Project deleted.");
});
$("newProject").onclick = () => modal("project");
$("newDoc").onclick = () => modal("doc");
$("cancel").onclick = () => $("create").close();
action("documents", "change", () =>
  openThread(
    null,
    docs.find((d) => d.id === $("documents").value),
  ),
);
action("saveProject", "click", async () => {
  await rows(
    db
      .from("projects")
      .update({ instructions: $("pi").value })
      .eq("id", project.id)
      .select("id")
      .single(),
  );
  project.instructions = $("pi").value;
  tell("Project instructions saved.");
});
action("saveDoc", "click", async () => {
  await rows(
    db
      .from("documents")
      .update({ instructions: $("di").value })
      .eq("id", doc.id)
      .select("id")
      .single(),
  );
  doc.instructions = $("di").value;
  tell("Document instructions saved.");
});
action("createForm", "submit", async () => {
  const values = {
    title: $("title").value.trim(),
    instructions: $("instructions").value,
  };
  if (mode === "edit") {
    const changes = {
      title: values.title,
      description: $("projectDescription").value.trim(),
    };
    await rows(
      db
        .from("projects")
        .update(changes)
        .eq("id", project.id)
        .select("id")
        .single(),
    );
    Object.assign(project, changes);
    $("heading").textContent = changes.title;
    $("description").textContent = changes.description;
    $("description").hidden = !changes.description;
    $("projects").querySelector('[aria-current="true"]').textContent =
      changes.title;
    $("create").close();
    return;
  }
  if (mode === "project") {
    values.description = $("projectDescription").value.trim();
    const p = await rows(
      db.from("projects").insert(values).select("id").single(),
    );
    $("create").close();
    await loadProjects(p.id);
    return;
  }
  const file = $("file").files[0];
  let source = $("paste").value,
    kind = "text";
  if (file && source.trim()) throw Error("Choose a file or pasted text.");
  if (file) {
    if (file.size > 2 * 1024 * 1024)
      throw Error("Choose a file smaller than 2 MiB.");
    if (/\.pdf$/i.test(file.name)) {
      kind = "pdf";
      source = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result.split(",")[1]);
        r.onerror = () => reject(Error("Cannot read PDF."));
        r.readAsDataURL(file);
      });
    } else if (/\.docx$/i.test(file.name)) {
      const { default: mammoth } = await import("mammoth/mammoth.browser");
      source = (
        await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
      ).value;
    } else if (/\.(md|txt)$/i.test(file.name)) source = await file.text();
    else throw Error("Choose PDF, DOCX, Markdown, or plain text.");
  }
  if (kind === "text" && source.length > 120000)
    throw Error("Use up to 120,000 text characters.");
  const d = await rows(
    db
      .from("documents")
      .insert({ ...values, project_id: project.id, source, kind })
      .select("id")
      .single(),
  );
  $("create").close();
  await loadDocs();
  await openThread(
    null,
    docs.find((item) => item.id === d.id),
  );
});
$("prompt").addEventListener("keydown", (event) => {
  if (
    event.key === "Enter" &&
    !event.isComposing &&
    (event.ctrlKey || event.metaKey)
  ) {
    event.preventDefault();
    $("compose").requestSubmit();
  }
});
action("compose", "submit", async () => {
  const request = $("prompt").value.trim();
  if (!request) return;
  const prompt = formatPrompt(request, $("format").value);
  if (
    (project && project.instructions !== $("pi").value) ||
    (doc && doc.instructions !== $("di").value)
  )
    throw Error("Save your edited instructions before generating.");
  if (!doc && !chat) {
    chat = await rows(
      db
        .from("chats")
        .insert({
          project_id: project?.id || null,
          title: Array.from(request).slice(0, 72).join(""),
        })
        .select("id,title")
        .single(),
    );
    chats.unshift(chat);
    renderChats();
    $("threadTitle").textContent = chat.title;
  }
  const id = crypto.randomUUID();
  tell("Waiting for Claude…");
  const { error } = await db.functions.invoke("generate", {
    body: doc
      ? { id, document_id: doc.id, prompt }
      : { id, chat_id: chat.id, prompt },
  });
  if (error) {
    let message = error.message;
    try {
      message = (await error.context.json()).error || message;
    } catch {}
    await history();
    throw Error(message);
  }
  $("prompt").value = "";
  await history();
  tell("Reply saved.");
  $("compose").scrollIntoView({ block: "nearest" });
});
if (db) {
  db.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      signed(false);
      $("create").close();
      $("remove").close();
      $("chats").replaceChildren();
      $("prompt").value = "";
      chat = null;
      chats = [];
      $("history").replaceChildren();
      $("projects").replaceChildren();
      $("pi").value = "";
      $("di").value = "";
      project = doc = null;
      projects = [];
      docs = [];
    }
  });
  run(async () => {
    const { data } = await db.auth.getSession();
    if (data.session) await enter();
  });
} else {
  $("sign").hidden = true;
  $("login").querySelector("h1").textContent = "Workspace setup";
  $("login").querySelector("p").textContent =
    "Sign-in will open when the workspace owner connects Supabase.";
}
