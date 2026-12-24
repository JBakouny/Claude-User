import "./style.css";
import { createClient } from "@supabase/supabase-js";
import purify from "dompurify";
import { formatPrompt, readPrompt } from "./formats.mjs";
import { replyActions } from "./downloads.mjs";
import { toHtml } from "./footnotes.mjs";
import { imageUrl, maxImages, prepareImage } from "./images.mjs";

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
  chats = [], // every chat of this user, newest first
  docs = [], // files of the open project
  project = null,
  chat = null,
  doc = null,
  memory = null, // memory row of the open project
  editing, // what the shared dialog is doing
  removing, // { name, run } awaiting confirmation
  found, // parsed Claude export
  pictures = [], // pictures waiting in the composer
  busy = false;
const narrow = matchMedia("(max-width: 760px)");

const tell = (text) => {
  $("notice").textContent = text;
  clearTimeout(tell.timer);
  if (!busy && text) tell.timer = setTimeout(() => tell(""), 6000);
};
const node = (tag, text, className = "") =>
  Object.assign(document.createElement(tag), { textContent: text, className });

async function run(fn, message = "Working…") {
  if (busy) return;
  busy = true;
  const locked = document.querySelectorAll("#login,#sidebar,#topbar,#projectHead,#projectBody,#document,#compose,dialog");
  locked.forEach((el) => (el.inert = true));
  tell(message);
  let result = "";
  try {
    result = (await fn()) || "";
  } catch (e) {
    result = e.message || "Request failed.";
    const box = document.querySelector("dialog[open] [role=alert]");
    if (box) {
      box.textContent = result;
      result = "";
    }
  } finally {
    busy = false;
    locked.forEach((el) => (el.inert = false));
    tell(result);
  }
}
const on = (id, event, fn, message) =>
  $(id).addEventListener(event, (e) => {
    e.preventDefault();
    run(fn, message);
  });
async function rows(query) {
  const { data, error } = await query;
  if (error) throw Error(error.message);
  return data;
}
const scope = (query, id) => (id ? query.eq("project_id", id) : query.is("project_id", null));

/* Navigation */
function show(view) {
  $("editor").dataset.view = view;
  $("editor").scrollTop = 0;
  document.querySelectorAll("details.menu").forEach((m) => (m.open = false));
  if (narrow.matches) $("desk").classList.add("closed");
  const inThread = view === "thread";
  $("threadMenu").hidden = !inThread || !chat;
  $("crumb").hidden = !inThread || !project;
  $("crumb").textContent = project?.title || "";
  $("threadTitle").textContent = doc?.title || chat?.title || "";
  $("starChat").textContent = chat?.starred ? "Unstar" : "Star";
  $("document").hidden = !inThread || !doc;
  $("document").open = false;
  $("attach").hidden = !project;
  $("contextLabel").textContent = doc ? "Using " + doc.title : project && !inThread ? "" : project?.title || "";
  $("prompt").placeholder = inThread
    ? "Reply to Claude…"
    : project
      ? "Start a chat in this project"
      : "How can I help you today?";
  renderLists();
}
function resetComposer() {
  $("prompt").value = "";
  $("format").value = "chat";
  syncFormat();
  setWeb(false);
  setPictures([]);
}
function link(title, current, open) {
  const b = node("button", title);
  b.type = "button";
  b.dir = "auto";
  b.title = title;
  if (current) b.setAttribute("aria-current", "true");
  b.onclick = () => run(open);
  return b;
}
function renderLists() {
  const term = $("search").value.trim().toLocaleLowerCase();
  const matches = (item) => item.title.toLocaleLowerCase().includes(term);
  const chatLink = (c) => link(c.title, chat?.id === c.id, () => openChat(c));
  const shownProjects = projects.filter(matches),
    shown = chats.filter(matches),
    starred = shown.filter((c) => c.starred);
  $("projects").replaceChildren(
    ...shownProjects.map((p) => link(p.title, project?.id === p.id && !chat && !doc, () => openProject(p))),
  );
  $("starred").replaceChildren(...starred.map(chatLink));
  $("starredTitle").hidden = !starred.length;
  $("chats").replaceChildren(...shown.filter((c) => !c.starred).map(chatLink));
  $("noMatch").hidden = !term || shown.length + shownProjects.length > 0;
  const own = project ? chats.filter((c) => c.project_id === project.id) : [];
  $("projectChats").replaceChildren(...own.map(chatLink));
  $("noChats").hidden = own.length > 0;
}
function openHome() {
  project = chat = doc = memory = null;
  resetComposer();
  const hour = new Date().getHours();
  $("greeting").textContent = hour < 5 ? "Good night" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  show("home");
  if (!narrow.matches) $("prompt").focus();
}
async function loadProject(p) {
  if (project?.id !== p?.id) {
    docs = p
      ? await rows(db.from("documents").select("id,title,kind,instructions").eq("project_id", p.id).order("created_at"))
      : [];
    memory = p ? await loadMemory(p.id) : null;
  }
  project = p;
}
async function openProject(p) {
  project = null;
  await loadProject(p);
  chat = doc = null;
  resetComposer();
  renderProject();
  show("project");
}
function renderProject() {
  $("heading").textContent = project.title;
  $("description").textContent = project.description;
  $("description").hidden = !project.description;
  $("instructionsPreview").textContent = project.instructions || "Tell Claude how to work in this project.";
  const text = memory?.content.trim();
  $("memoryPreview").textContent = text || "Nothing remembered yet.";
  $("memoryDate").textContent = !text
    ? ""
    : memory.enabled
      ? "Updated " + new Date(memory.updated_at).toLocaleDateString()
      : "Off. Claude does not use it.";
  $("documents").replaceChildren(
    ...docs.map((d) => {
      const item = node("li", ""),
        open = node("button", d.title),
        remove = node("button", "×", "icon");
      open.type = remove.type = "button";
      open.dir = "auto";
      open.title = d.title;
      open.onclick = () => run(() => openDoc(d));
      remove.setAttribute("aria-label", "Delete " + d.title);
      remove.onclick = () =>
        confirmRemoval("file", d.title, "This also deletes the conversation about it.", async () => {
          await rows(db.from("documents").delete().eq("id", d.id).select("id").single());
          docs = docs.filter((x) => x !== d);
          renderProject();
          return "File deleted.";
        });
      item.append(open, remove);
      return item;
    }),
  );
  $("noFiles").hidden = docs.length > 0;
}
async function openChat(c) {
  await loadProject(projects.find((p) => p.id === c.project_id) || null);
  chat = c;
  doc = null;
  await openThread();
}
async function openDoc(d) {
  chat = null;
  doc = d;
  $("di").value = d.instructions;
  $("source").textContent = "File: " + d.title + " · " + (d.kind === "pdf" ? "PDF" : "text") + " · instructions";
  await openThread();
}
async function openThread() {
  resetComposer();
  $("history").replaceChildren();
  show("thread");
  await history();
  $("editor").scrollTop = $("editor").scrollHeight;
}

/* Conversation */
const tags = "p b strong i em code pre ul li ol table thead tbody tr td th blockquote hr br h1 h2 h3 h4 h5 h6 del sup".split(" ");
const clean = (html) => purify.sanitize(html, { ALLOWED_TAGS: tags, ALLOWED_ATTR: ["data-note"], ALLOW_DATA_ATTR: false });
// Only footnotes get links, and only from addresses that are visible as text.
function linkAddresses(el) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT),
    texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const text of texts) {
    const parts = text.data.split(/(https?:\/\/[^\s<>"]+)/);
    if (parts.length < 2) continue;
    text.replaceWith(
      ...parts.flatMap((part, i) => {
        if (i % 2 === 0) return part;
        const address = part.replace(part.includes("(") ? /[.,;:!?]+$/ : /[.,;:!?)]+$/, "");
        const a = Object.assign(node("a", address), { href: address, target: "_blank", rel: "noopener noreferrer" });
        return [a, part.slice(address.length)];
      }),
    );
  }
}
function renderAnswer(out, markdown, live = false) {
  const { html, notes } = toHtml(markdown, live);
  out.innerHTML = clean(html);
  if (notes.length) {
    const list = node("ol", "", "notes");
    for (const note of notes) {
      const item = node("li", "");
      item.innerHTML = clean(note);
      linkAddresses(item);
      list.append(item);
    }
    out.append(list);
  }
  for (const el of out.querySelectorAll("p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote")) el.dir = "auto";
}
function pictureView(source, label) {
  const box = node("div", "", "picture"),
    open = node("button", ""),
    img = Object.assign(new Image(), { alt: label });
  if (source) img.src = source;
  open.type = "button";
  open.setAttribute("aria-label", "Enlarge " + label.toLowerCase());
  open.onclick = () => {
    if (!img.src) return;
    $("viewer").querySelector("img").src = img.src;
    $("viewer").showModal();
  };
  open.append(img);
  box.append(open);
  return { box, img };
}
const seen = new Map(); // saved pictures already loaded, by id
async function loadPictures(waiting) {
  for (let i = 0; i < waiting.length; i += 4) {
    const batch = waiting.slice(i, i + 4);
    const found = await rows(db.from("turn_images").select("id,media_type,data").in("id", batch.map((w) => w.id)));
    for (const row of found) {
      seen.set(row.id, imageUrl(row));
      batch.find((w) => w.id === row.id).img.src = seen.get(row.id);
    }
  }
}
function turnView(text, sources = []) {
  const article = node("article", ""),
    ask = node("p", text, "ask"),
    out = node("div", "", "answer");
  ask.dir = out.dir = "auto";
  const views = sources.map((source, i) => pictureView(source, "Picture " + (i + 1)));
  if (views.length) {
    const strip = node("div", "", "pictures");
    strip.append(...views.map((v) => v.box));
    article.append(strip);
  }
  article.append(ask, out);
  $("history").append(article);
  return { article, out, images: views.map((v) => v.img) };
}
async function history() {
  const turns = await rows(
    db
      .from("turns")
      .select("prompt,output,status,turn_images(id)")
      .eq(doc ? "document_id" : "chat_id", (doc || chat).id)
      .order("created_at")
      .order("position", { referencedTable: "turn_images" }),
  );
  const waiting = [];
  $("history").replaceChildren();
  for (const t of turns) {
    const request = readPrompt(t.prompt);
    const { article, out, images } = turnView(request.text, t.turn_images.map(({ id }) => seen.get(id)));
    t.turn_images.forEach(({ id }, i) => seen.has(id) || waiting.push({ id, img: images[i] }));
    if (t.output) {
      renderAnswer(out, t.output);
      if (t.status === "truncated") article.append(node("p", "Output limit reached. Ask Claude to continue.", "fine"));
      article.append(replyActions(out, t.output, (doc || chat).title, request.format, tell));
    } else
      out.replaceWith(
        node(
          "p",
          t.status === "pending"
            ? "Generation in progress. Reopen this chat to check."
            : t.status === "complete"
              ? "No reply was saved."
              : "Generation interrupted.",
          "fine",
        ),
      );
  }
  loadPictures(waiting).catch(() => tell("Some pictures could not be loaded. Reopen this chat to try again."));
}
async function generate(body, { onText, onSearch } = {}) {
  const { data } = await db.auth.getSession();
  const response = await fetch(url + "/functions/v1/generate", {
    method: "POST",
    headers: {
      apikey: key,
      authorization: "Bearer " + data.session?.access_token,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  }).catch(() => {
    throw Error("Could not reach the workspace. Check your connection.");
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw Error(problem.error || "Request failed.");
  }
  if (!response.headers.get("content-type")?.includes("ndjson")) return response.json();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "",
    done = false;
  for (;;) {
    const part = await reader.read().catch(() => ({ done: true }));
    if (part.done) break;
    buffer += part.value;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.error) throw Error(event.error);
      if (event.text) onText(event.text);
      if (event.search != null) onSearch(event.search);
      if (event.done) done = true;
    }
  }
  if (!done) throw Error("The connection was interrupted. Reopen this chat to check for the reply.");
}
async function send() {
  const request = $("prompt").value.trim();
  if (!request) return;
  const format = $("format").value,
    prompt = formatPrompt(request, format),
    images = pictures;
  if (doc && doc.instructions !== $("di").value) throw Error("Save your edited instructions before sending.");
  if (!doc && !chat) {
    chat = await rows(
      db
        .from("chats")
        .insert({ project_id: project?.id || null, title: Array.from(request.replace(/\s+/g, " ")).slice(0, 72).join("") })
        .select("id,title,project_id,starred")
        .single(),
    );
    chats.unshift(chat);
    $("history").replaceChildren();
    show("thread");
  }
  $("prompt").value = "";
  setPictures([]);
  const { out } = turnView(request, images.map(imageUrl));
  const searching = node("p", "", "searching");
  searching.dir = "auto";
  searching.hidden = true;
  out.before(searching);
  out.classList.add("thinking");
  const editor = $("editor");
  editor.scrollTop = editor.scrollHeight;
  let text = "",
    frame = 0;
  const paint = () => {
    frame = 0;
    // Follow the reply only while the reader is already at the bottom.
    const follow = editor.scrollHeight - editor.scrollTop - editor.clientHeight < 80;
    renderAnswer(out, text, true);
    if (follow) editor.scrollTop = editor.scrollHeight;
  };
  try {
    await generate(
      {
        id: crypto.randomUUID(),
        [doc ? "document_id" : "chat_id"]: (doc || chat).id,
        prompt,
        images,
        web_search: $("web").getAttribute("aria-pressed") === "true",
        stream: true,
      },
      {
        onText: (piece) => {
          text += piece;
          frame ||= requestAnimationFrame(paint);
        },
        onSearch: (query) => {
          searching.hidden = false;
          searching.textContent = "Searching the web: " + query;
        },
      },
    );
  } catch (e) {
    $("prompt").value = request;
    setPictures(images);
    await history();
    throw e;
  } finally {
    cancelAnimationFrame(frame);
  }
  const top = editor.scrollTop,
    atEnd = editor.scrollHeight - top - editor.clientHeight < 80;
  await history();
  editor.scrollTop = atEnd ? editor.scrollHeight : top;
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
}
$("format").onchange = syncFormat;
function setWeb(value) {
  $("web").setAttribute("aria-pressed", value);
  $("webHint").hidden = !value;
}
$("web").onclick = () => setWeb($("web").getAttribute("aria-pressed") !== "true");
function setPictures(list) {
  pictures = list;
  $("pictures").hidden = !list.length;
  $("pictures").replaceChildren(
    ...list.map((picture, i) => {
      const { box } = pictureView(imageUrl(picture), "Picture " + (i + 1)),
        remove = node("button", "×", "icon");
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove picture " + (i + 1));
      remove.onclick = () => setPictures(pictures.filter((p) => p !== picture));
      box.append(remove);
      return box;
    }),
  );
}
async function addPictures(files) {
  const room = maxImages - pictures.length,
    added = [];
  for (const file of files.slice(0, room)) added.push(await prepareImage(file));
  setPictures([...pictures, ...added]);
  if (files.length > room) return "You can send up to " + maxImages + " pictures in one message.";
}
const imagesIn = (transfer) => [...(transfer?.files || [])].filter((f) => f.type.startsWith("image/"));
$("addPicture").onclick = () => $("pictureFiles").click();
$("pictureFiles").onchange = () => {
  const files = [...$("pictureFiles").files];
  $("pictureFiles").value = "";
  run(() => addPictures(files));
};
$("prompt").addEventListener("paste", (e) => {
  const files = imagesIn(e.clipboardData);
  // Office programs put a picture next to copied text. Then the text is what was meant.
  if (!files.length || e.clipboardData.getData("text/plain")) return;
  e.preventDefault();
  run(() => addPictures(files)).then(() => $("prompt").focus());
});
$("compose").addEventListener("dragover", (e) => {
  if (e.dataTransfer.types.includes("Files")) e.preventDefault();
});
$("compose").addEventListener("drop", (e) => {
  if (!e.dataTransfer.types.includes("Files")) return;
  e.preventDefault();
  const files = imagesIn(e.dataTransfer);
  run(files.length ? () => addPictures(files) : () => "Drop pictures here. Add other files to a project.");
});
$("closeViewer").onclick = () => $("viewer").close();
$("viewer").onclick = (e) => {
  if (e.target === $("viewer")) $("viewer").close();
};
on("compose", "submit", send, "");
$("prompt").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing || e.shiftKey) return;
  // On touch keyboards Enter adds a line, as there is no Shift+Enter.
  if (matchMedia("(pointer: coarse)").matches && !e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  if (!busy) $("compose").requestSubmit();
});

/* Create, edit and delete */
function openForm(kind) {
  editing = kind;
  const forms = {
    project: ["Create a project", "Create"],
    details: ["Edit project details", "Save"],
    instructions: ["Project instructions", "Save"],
    rename: ["Rename chat", "Save"],
    file: ["Add a file", "Add"],
  };
  $("createForm").reset();
  $("formError").textContent = "";
  [$("modalTitle").textContent, $("submitItem").textContent] = forms[kind];
  $("titleField").hidden = kind === "instructions";
  $("title").required = kind !== "instructions" && kind !== "file";
  $("title").placeholder = kind === "file" ? "Uses the file name if empty" : "";
  $("descriptionField").hidden = kind !== "project" && kind !== "details";
  $("upload").hidden = kind !== "file";
  $("instructionsField").hidden = kind === "details" || kind === "rename";
  $("instructionsLabel").textContent = kind === "file" ? "Instructions for this file" : "Instructions";
  if (kind === "details") {
    $("title").value = project.title;
    $("projectDescription").value = project.description;
  }
  if (kind === "instructions") $("instructions").value = project.instructions;
  if (kind === "rename") $("title").value = chat.title;
  $("create").showModal();
}
async function readFile(file) {
  if (file.size > 2 * 1024 * 1024) throw Error("Choose a file smaller than 2 MiB.");
  if (/\.pdf$/i.test(file.name)) {
    const source = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result.split(",")[1]);
      r.onerror = () => reject(Error("Cannot read PDF."));
      r.readAsDataURL(file);
    });
    return { kind: "pdf", source };
  }
  if (/\.docx$/i.test(file.name)) {
    const { default: mammoth } = await import("mammoth/mammoth.browser");
    return { kind: "text", source: (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value };
  }
  if (/\.(md|txt)$/i.test(file.name)) return { kind: "text", source: await file.text() };
  throw Error("Choose PDF, DOCX, Markdown, or plain text.");
}
const projectFields = "id,title,description,instructions";
on("createForm", "submit", async () => {
  const title = $("title").value.trim(),
    instructions = $("instructions").value,
    description = $("projectDescription").value.trim();
  if ($("title").required && !title) throw Error("Enter a name.");
  if (editing === "project") {
    const p = await rows(db.from("projects").insert({ title, description, instructions }).select(projectFields).single());
    projects.push(p);
    $("create").close();
    return openProject(p);
  }
  if (editing === "details" || editing === "instructions") {
    const changes = editing === "details" ? { title, description } : { instructions };
    Object.assign(project, await rows(db.from("projects").update(changes).eq("id", project.id).select(projectFields).single()));
    $("create").close();
    renderProject();
    renderLists();
    return "Saved.";
  }
  if (editing === "rename") {
    Object.assign(chat, await rows(db.from("chats").update({ title }).eq("id", chat.id).select("title").single()));
    $("create").close();
    return show("thread");
  }
  const file = $("file").files[0],
    pasted = $("paste").value;
  if (file && pasted.trim()) throw Error("Choose a file or pasted text.");
  if (!file && !title) throw Error("Enter a name.");
  const { kind, source } = file ? await readFile(file) : { kind: "text", source: pasted };
  if (kind === "text" && source.length > 120000) throw Error("Use up to 120,000 text characters.");
  const d = await rows(
    db
      .from("documents")
      .insert({ title: title || file.name.slice(0, 160), instructions, project_id: project.id, source, kind })
      .select("id,title,kind,instructions")
      .single(),
  );
  docs.push(d);
  $("create").close();
  renderProject();
  await openDoc(d);
});
function confirmRemoval(kind, name, detail, action) {
  removing = action;
  $("removeTitle").textContent = "Delete " + kind + "?";
  $("removeDescription").textContent = "Permanently delete “" + name + "”? " + detail + " This cannot be undone.";
  $("remove").showModal();
  $("keepItem").focus();
}
$("keepItem").onclick = () => $("remove").close();
$("remove").addEventListener("close", () => (removing = null));
on("confirmDelete", "click", async () => {
  const action = removing;
  if (!$("remove").open || !action) return;
  $("remove").close();
  return action();
});
$("deleteProject").onclick = () => {
  const target = project;
  confirmRemoval("project", target.title, "Its chats, files, memory and saved replies are deleted too.", async () => {
    await rows(db.from("projects").delete().eq("id", target.id).select("id").single());
    await loadAll();
    openHome();
    return "Project deleted.";
  });
};
$("deleteChat").onclick = () => {
  const target = chat;
  confirmRemoval("chat", target.title, "Its messages are deleted too.", async () => {
    await rows(db.from("chats").delete().eq("id", target.id).select("id").single());
    chats = chats.filter((c) => c !== target);
    if (project) await openProject(project);
    else openHome();
    return "Chat deleted.";
  });
};
on("starChat", "click", async () => {
  Object.assign(chat, await rows(db.from("chats").update({ starred: !chat.starred }).eq("id", chat.id).select("starred").single()));
  show("thread");
  $("editor").scrollTop = $("editor").scrollHeight;
});
on("saveDoc", "click", async () => {
  const instructions = $("di").value;
  await rows(db.from("documents").update({ instructions }).eq("id", doc.id).select("id").single());
  doc.instructions = instructions;
  return "Instructions saved.";
});
$("newProject").onclick = () => openForm("project");
$("editProject").onclick = () => openForm("details");
$("editInstructions").onclick = () => openForm("instructions");
$("renameChat").onclick = () => openForm("rename");
$("newDoc").onclick = $("attach").onclick = () => openForm("file");
$("cancel").onclick = () => $("create").close();
on("newChat", "click", openHome, "");
on("crumb", "click", () => openProject(project));
$("search").oninput = renderLists;

/* Memory */
let memoryProject = null, // null means personal chats
  memoryLoaded = "";
const loadMemory = (id) => rows(scope(db.from("memories").select("id,content,enabled,updated_at"), id).maybeSingle());
async function saveMemoryRow(id, values) {
  const existing = await loadMemory(id);
  const fields = "id,content,enabled,updated_at";
  return rows(
    existing
      ? db.from("memories").update({ ...values, updated_at: new Date().toISOString() }).eq("id", existing.id).select(fields).single()
      : db.from("memories").insert({ project_id: id, ...values }).select(fields).single(),
  );
}
async function openMemory(p) {
  const row = await loadMemory(p?.id);
  memoryProject = p;
  memoryLoaded = $("memoryText").value = row?.content || "";
  $("memoryEnabled").checked = row?.enabled ?? true;
  $("memoryError").textContent = "";
  $("memoryTitle").textContent = p ? "Project memory" : "Personal memory";
  $("memoryScope").textContent = p
    ? "Used in every chat of “" + p.title + "”. Other projects do not see it."
    : "Used in chats that are outside a project.";
  $("memory").showModal();
}
function memorySaved(row) {
  if (memoryProject && memoryProject.id === project?.id) {
    memory = row;
    renderProject();
  }
}
on("memoryForm", "submit", async () => {
  memorySaved(
    await saveMemoryRow(memoryProject?.id || null, {
      content: $("memoryText").value.trim(),
      enabled: $("memoryEnabled").checked,
    }),
  );
  $("memory").close();
  return "Memory saved.";
});
on(
  "refreshMemory",
  "click",
  async () => {
    $("memoryError").textContent = "";
    if ($("memoryText").value !== memoryLoaded) throw Error("Save your edits first, then update from work.");
    await generate({ mode: "memory", project_id: memoryProject?.id || null });
    const row = await loadMemory(memoryProject?.id);
    memoryLoaded = $("memoryText").value = row.content;
    memorySaved(row);
    return "Memory updated.";
  },
  "Claude is reading your work…",
);
$("closeMemory").onclick = () => $("memory").close();
on("personalMemory", "click", () => openMemory(null));
on("projectMemory", "click", () => openMemory(project));

/* Import from a Claude data export */
$("openImport").onclick = () => {
  $("account").open = false;
  $("importForm").reset();
  $("importError").textContent = "";
  $("importChoices").hidden = true;
  $("runImport").disabled = true;
  found = null;
  $("import").showModal();
};
$("closeImport").onclick = () => $("import").close();
on("exportFiles", "change", async () => {
  $("importError").textContent = "";
  $("importChoices").hidden = true;
  $("runImport").disabled = true;
  const files = [...$("exportFiles").files];
  if (!files.length) return;
  const { readExport } = await import("./import.mjs");
  found = await readExport(files);
  const names = new Map(found.projects.map((p) => [p.id, p.title]));
  const option = (item, group, title, detail) => {
    const label = node("label", "", "check"),
      box = Object.assign(document.createElement("input"), { type: "checkbox" }),
      words = node("span", title + " ");
    words.dir = "auto";
    words.append(node("small", detail));
    box.onchange = () => ($("runImport").disabled = !$("importList").querySelector(":checked"));
    label.append(box, words);
    label.item = item;
    label.group = group;
    return label;
  };
  const count = (n, word) => n && n + " " + word + (n === 1 ? "" : "s");
  const list = [];
  if (found.personalMemory) list.push(option(null, "memory", "Personal memory", "added to your personal memory"));
  if (found.projects.length) list.push(node("h3", "Projects"));
  for (const p of found.projects) {
    const linked = found.chats.filter((c) => c.project === p.id).length;
    list.push(
      option(
        p,
        "project",
        p.title,
        [p.memory && "memory", count(p.docs.length, "file"), count(linked, "chat"), p.shortened && "instructions shortened to 8,000 characters"]
          .filter(Boolean)
          .join(" · "),
      ),
    );
  }
  // Chats that belong to an exported project come with it.
  const loose = found.chats.filter((c) => !names.has(c.project));
  if (loose.length) list.push(node("h3", "Chats"));
  for (const c of loose) list.push(option(c, "chat", c.title, c.date));
  $("importList").replaceChildren(...list);
  $("importTargetField").hidden = !loose.length;
  const titles = [...new Set([...projects, ...found.projects].map((p) => p.title))];
  $("importTarget").replaceChildren(new Option("Personal chats", ""), ...titles.map((t) => new Option(t, t)));
  $("importChoices").hidden = false;
});
$("importSearch").oninput = () => {
  const term = $("importSearch").value.trim().toLocaleLowerCase();
  for (const label of $("importList").querySelectorAll("label"))
    label.hidden = !label.textContent.toLocaleLowerCase().includes(term);
};
$("importSearch").onkeydown = (e) => {
  if (e.key === "Enter") e.preventDefault();
};
on(
  "importForm",
  "submit",
  async () => {
    const { mergeMemory } = await import("./import.mjs");
    const picked = [...$("importList").querySelectorAll("label")].filter((l) => l.querySelector("input").checked);
    const target = $("importTarget").value;
    let added = 0,
      skipped = 0;
    // Items already present are left as they are, so running an import again is safe.
    const ensure = async (title, extra = {}) => {
      let p = projects.find((x) => x.title === title);
      if (!p) {
        p = await rows(db.from("projects").insert({ title, ...extra }).select(projectFields).single());
        projects.push(p);
        added++;
      } else {
        const missing = Object.fromEntries(Object.entries(extra).filter(([k, v]) => v && !p[k]));
        if (Object.keys(missing).length)
          Object.assign(p, await rows(db.from("projects").update(missing).eq("id", p.id).select(projectFields).single()));
      }
      return p;
    };
    const remember = async (id, text) => {
      const current = (await loadMemory(id))?.content || "";
      const content = mergeMemory(current, text);
      if (content !== current) await saveMemoryRow(id, { content });
    };
    const addChat = async (c, projectId) => {
      const id = await rows(
        db.rpc("import_chat", { p_key: c.key, p_project: projectId, p_title: c.title, p_created: c.created, p_turns: c.turns }),
      );
      id ? added++ : skipped++;
    };
    try {
      for (const { group, item } of picked) {
        if (group === "memory") await remember(null, found.personalMemory);
        if (group === "project") {
          const p = await ensure(item.title, { description: item.description, instructions: item.instructions });
          if (item.memory) await remember(p.id, item.memory);
          const have = new Set((await rows(db.from("documents").select("title").eq("project_id", p.id))).map((d) => d.title));
          for (const d of item.docs) {
            if (have.has(d.title)) skipped++;
            else {
              await rows(db.from("documents").insert({ ...d, project_id: p.id, kind: "text" }));
              added++;
            }
          }
          for (const c of found.chats.filter((x) => x.project === item.id)) await addChat(c, p.id);
        }
        if (group === "chat") await addChat(item, target ? (await ensure(target)).id : null);
      }
    } finally {
      await loadAll();
      if (project) await openProject(projects.find((p) => p.id === project.id));
      else renderLists();
    }
    $("import").close();
    return `Import finished. ${added} added${skipped ? `, ${skipped} already here` : ""}.`;
  },
  "Importing…",
);

/* Sidebar and menus */
$("hideSidebar").onclick = $("shade").onclick = () => $("desk").classList.add("closed");
$("showSidebar").onclick = () => $("desk").classList.remove("closed");
document.addEventListener("click", (e) => {
  for (const menu of document.querySelectorAll("details.menu[open]"))
    if (!menu.contains(e.target) || e.target.closest(".menu > div")) menu.open = false;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") document.querySelectorAll("details.menu[open]").forEach((m) => (m.open = false));
});

/* Session */
async function loadAll() {
  [projects, chats] = await Promise.all([
    rows(db.from("projects").select(projectFields).order("created_at")),
    rows(db.from("chats").select("id,title,project_id,starred").order("created_at", { ascending: false })),
  ]);
}
async function enter() {
  const members = await rows(db.from("workroom_members").select("user_id"));
  if (!members.length) {
    await db.auth.signOut();
    throw Error("This login has not been granted workspace access.");
  }
  await loadAll();
  const { data } = await db.auth.getUser();
  $("who").textContent = data.user?.email || "Account";
  $("avatar").textContent = $("who").textContent[0].toUpperCase();
  $("desk").hidden = false;
  $("login").hidden = true;
  openHome();
}
on("sign", "submit", async () => {
  if (!db) throw Error("Configure Supabase before signing in.");
  await rows(db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value }));
  $("password").value = "";
  await enter();
});
on("logout", "click", async () => {
  await db.auth.signOut({ scope: "local" });
  location.reload();
});
if (db)
  db.auth.onAuthStateChange((event) => {
    // Reload after an expired session so no private content stays on the page.
    if (event === "SIGNED_OUT" && !$("desk").hidden) location.reload();
  });
else {
  $("sign").hidden = true;
  $("login").querySelector("p").textContent = "Sign-in will open when the workspace owner connects Supabase.";
}
