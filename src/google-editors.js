const editors = [
  { name: "Sheets", path: "spreadsheets", type: "spreadsheet", formats: ["xlsx", "xls", "csv", "ods", "tsv"] },
  { name: "Docs", path: "document", type: "document", formats: ["docx", "doc", "odt", "rtf"] },
  { name: "Slides", path: "presentation", type: "presentation", formats: ["pptx", "ppt", "odp"] },
];

export function editorFor(ext) {
  return editors.find(editor => editor.formats.includes(ext));
}

function button(label) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  return element;
}

function editorLink(editor, id = "") {
  const link = document.createElement("a");
  link.className = "editor-link";
  link.href = "https://docs.google.com/" + editor.path + (id ? "/d/" + id + "/edit" : "/u/0/");
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  const icon = new Image(24, 24);
  icon.alt = "";
  icon.referrerPolicy = "no-referrer";
  const logo = editor.name.toLowerCase() + "_2020q4";
  icon.src = "https://fonts.gstatic.com/s/i/productlogos/" + logo + "/v1/web-64dp/logo_" + logo + "_color_2x_web_64dp.png";
  link.append(icon, "Open in Google " + editor.name);
  return link;
}

export function showGoogleEditor(container, { file, blob, download, target, save }) {
  const editor = editorFor(file.extension);
  if (!editor) return;
  const row = document.createElement("div");
  const note = document.createElement("p");
  note.setAttribute("role", "status");
  const open = editorLink(editor);
  const saveCopy = button("Save edited copy to Telegram");
  saveCopy.className = "secondary";
  row.append(open);
  if (target) row.append(saveCopy);
  container.replaceChildren(row, note);
  container.classList.remove("hidden");

  function manual() {
    note.textContent = "Downloads this file and opens Google " + editor.name + ". Choose the folder icon → Upload, then select the downloaded file.";
    open.onclick = () => {
      download.click();
      note.textContent = "In Google " + editor.name + ", choose the folder icon → Upload. After editing, use File → Download and select the edited file here.";
    };
    const input = document.createElement("input");
    input.type = "file";
    input.hidden = true;
    input.accept = editor.formats.map(ext => "." + ext).join(",");
    container.append(input);
    saveCopy.onclick = () => {
      input.value = "";
      input.click();
    };
    input.onchange = () => {
      const edited = input.files[0];
      if (edited) saveEdited(edited);
    };
  }

  async function saveEdited(edited) {
    if (!container.contains(row) || !target) return;
    const ext = edited.name.split(".").pop().toLowerCase();
    if (!edited.size || !editor.formats.includes(ext)) {
      note.textContent = "Choose a non-empty " + editor.formats.join(", ") + " file.";
      return;
    }
    const name = edited.name.replace(/\.[^.]+$/, "") + " (edited)." + ext;
    if (!window.confirm("Upload " + name + " to " + target.label + " in Telegram as a new file? The original will stay unchanged.")) return;
    saveCopy.disabled = true;
    try {
      await save(new File([edited], name, { type: edited.type }), target);
      note.textContent = name + " queued for upload to " + target.label + ".";
    } catch (error) {
      note.textContent = "Could not queue this copy. " + error.message;
    } finally { saveCopy.disabled = false; }
  }

  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  if (!clientId || !target) {
    manual();
    return;
  }
  // Only deployments configured for Drive load the Google authorization library.
  const key = ["bean-editor", target.owner, file.file_id].join(":");
  let id;
  try { id = localStorage.getItem(key); } catch {}
  const action = button("Create editable Google copy");
  const fallback = button("Use manual upload");
  fallback.className = "secondary";
  const reset = button("Unlink");
  reset.className = "secondary";
  function linked() {
    const link = editorLink(editor, id);
    row.replaceChildren(link, saveCopy, reset);
    note.textContent = "This opens your saved Drive copy. Saving to Telegram creates a separate file.";
    saveCopy.onclick = () => authorize(async drive => {
      const edited = await drive.exportFile(id, file, editor);
      await saveEdited(edited);
    });
    reset.onclick = () => {
      try { localStorage.removeItem(key); } catch {}
      id = null;
      unlinked();
    };
    return link;
  }
  function unlinked() {
    row.replaceChildren(action, fallback);
    action.replaceChildren(open.querySelector("img").cloneNode(), "Open in Google " + editor.name);
    action.className = "editor-link";
    note.textContent = "Creates an editable copy of this file in your Google Drive.";
    action.onclick = () => authorize(async drive => {
      const newId = await drive.importFile(file, blob, editor);
      try { localStorage.setItem(key, newId); } catch {}
      if (!container.contains(row)) return;
      id = newId;
      linked().click();
    });
    fallback.onclick = () => {
      row.replaceChildren(open, saveCopy);
      manual();
    };
  }
  let api;
  async function authorize(work) {
    if (!api) return;
    for (const control of row.querySelectorAll("button")) control.disabled = true;
    try {
      note.textContent = "Waiting for Google permission…";
      const drive = await api.connect(clientId);
      if (!container.contains(row)) return;
      note.textContent = "Transferring your Google " + editor.name + " copy…";
      await work(drive);
    } catch (error) {
      note.textContent = error.message;
    } finally {
      for (const control of row.querySelectorAll("button")) control.disabled = false;
    }
  }
  if (id && /^[\w-]+$/.test(id)) linked();
  else unlinked();
  action.disabled = saveCopy.disabled = true;
  import("./google-drive.js").then(async module => {
    await module.loadIdentity();
    api = module;
    action.disabled = saveCopy.disabled = false;
  }).catch(() => {
    if (!container.contains(row)) return;
    row.replaceChildren(open, saveCopy);
    saveCopy.disabled = false;
    manual();
  });
}
