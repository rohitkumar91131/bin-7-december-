const scope = "https://www.googleapis.com/auth/drive.file";
const origin = "https://www.googleapis.com";
const types = {
  xls: "application/vnd.ms-excel", doc: "application/msword", ppt: "application/vnd.ms-powerpoint",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ods: "application/vnd.oasis.opendocument.spreadsheet", odt: "application/vnd.oasis.opendocument.text",
  odp: "application/vnd.oasis.opendocument.presentation", csv: "text/csv", tsv: "text/tab-separated-values", rtf: "application/rtf",
};

let loading;
export function loadIdentity() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
}

// Tokens live only in the closure for one user-initiated transfer.
export function connect(clientId) {
  return new Promise((resolve, reject) => {
    const denied = () => reject(new Error("Google authorization was cancelled or unavailable. Allow pop-ups and retry."));
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope, include_granted_scopes: false,
      error_callback: denied,
      callback: result => {
        if (!result.access_token || !result.scope?.split(" ").includes(scope)) return denied();
        resolve(driveApi(result.access_token));
      },
    });
    client.requestAccessToken({ prompt: "" });
  });
}

function driveApi(token) {
  async function request(url, options = {}) {
    if (new URL(url).origin !== origin) throw new Error("Unexpected Google Drive upload location.");
    const response = await fetch(url, { ...options, headers: { ...options.headers, Authorization: "Bearer " + token } });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error?.message || "Google Drive request failed (" + response.status + ").");
    }
    return response;
  }
  return {
    async importFile(file, blob, editor) {
      const mime = types[file.extension];
      const session = await request(origin + "/upload/drive/v3/files?uploadType=resumable&fields=id,mimeType", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String(blob.size) },
        body: JSON.stringify({ name: file.display_name.replace(/\.[^.]+$/, ""), mimeType: "application/vnd.google-apps." + editor.type }),
      });
      const location = session.headers.get("Location");
      if (!location) throw new Error("Drive did not return an upload address.");
      const response = await request(location, { method: "PUT", headers: { "Content-Type": mime }, body: blob });
      const created = await response.json();
      if (!created.id || !/^[\w-]+$/.test(created.id) || created.mimeType !== "application/vnd.google-apps." + editor.type) {
        throw new Error("Google Drive could not convert this file.");
      }
      return created.id;
    },
    async exportFile(id, file, editor) {
      const ext = ["xls", "doc", "ppt"].includes(file.extension) ? editor.formats[0] : file.extension;
      const response = await request(origin + "/drive/v3/files/" + id + "/export?mimeType=" + encodeURIComponent(types[ext]));
      return new File([await response.blob()], file.display_name.replace(/\.[^.]+$/, "." + ext), { type: types[ext] });
    },
  };
}
