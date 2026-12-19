import "./style.css";
import { createClient } from "@supabase/supabase-js";
import { marked } from "marked";
import purify from "dompurify";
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
  await openProject(projects.find((p) => p.id === selectId) || projects[0]);
}
async function openProject(p) {
  project = p;
  doc = null;
  $("project").hidden = !p;
  $("empty").hidden = !!p;
  $("heading").textContent = p?.title || "Your projects";
  if (!p) return;
  for (const b of $("projects").children)
    b.setAttribute("aria-current", String(b.dataset.id === p.id));
  $("pi").value = p.instructions;
  await loadDocs();
}
async function loadDocs(selectId) {
  docs = await rows(
    db
      .from("documents")
      .select("id,title,kind,instructions")
      .eq("project_id", project.id)
      .order("created_at"),
  );
  $("documents").replaceChildren(...docs.map((d) => new Option(d.title, d.id)));
  if (!docs.length) $("documents").append(new Option("No documents yet", ""));
  await openDoc(docs.find((d) => d.id === selectId) || docs[0]);
}
async function openDoc(d) {
  doc = d;
  $("document").hidden = !d;
  $("history").replaceChildren();
  $("prompt").value = "";
  if (!d) return;
  $("documents").value = d.id;
  $("di").value = d.instructions;
  $("source").textContent =
    "Source: " + d.title + " · " + (d.kind === "pdf" ? "PDF" : "text");
  await history();
}
async function history() {
  const turns = await rows(
    db
      .from("turns")
      .select("prompt,output,status")
      .eq("document_id", doc.id)
      .order("created_at"),
  );
  $("history").replaceChildren();
  for (const t of turns) {
    const a = node("article", ""),
      q = node("p", t.prompt);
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
          "del",
        ],
        ALLOWED_ATTR: [],
      });
      a.append(out);
      if (t.status === "truncated")
        a.append(node("p", "Output limit reached. Ask Claude to continue."));
      const save = node("button", "Download Markdown");
      save.onclick = () => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(
          new Blob([t.output], { type: "text/markdown" }),
        );
        link.download = doc.title + ".md";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 2000);
      };
      const copy = node("button", "Copy");
      copy.onclick = () =>
        run(async () => {
          await navigator.clipboard.writeText(t.output);
          tell("Copied.");
        });
      a.append(copy, save);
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
  $("upload").hidden = type === "project";
  $("modalTitle").textContent =
    type === "project" ? "New project" : "Add document";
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
$("newProject").onclick = () => modal("project");
$("newDoc").onclick = () => modal("doc");
$("cancel").onclick = () => $("create").close();
action("documents", "change", () =>
  openDoc(docs.find((d) => d.id === $("documents").value)),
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
  if (mode === "project") {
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
  await loadDocs(d.id);
});
action("compose", "submit", async () => {
  const prompt = $("prompt").value.trim();
  if (!prompt) return;
  if (
    project.instructions !== $("pi").value ||
    doc.instructions !== $("di").value
  )
    throw Error("Save your edited instructions before generating.");
  const id = crypto.randomUUID();
  tell("Claude is drafting…");
  const { error } = await db.functions.invoke("generate", {
    body: { id, document_id: doc.id, prompt },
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
  tell("Draft saved.");
});
if (db) {
  db.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      signed(false);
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
