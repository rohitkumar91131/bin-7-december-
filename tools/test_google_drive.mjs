import assert from "node:assert/strict";
import { connect } from "../src/google-drive.js";
import { editorFor } from "../src/google-editors.js";

const scope = "https://www.googleapis.com/auth/drive.file";
globalThis.window = { google: { accounts: { oauth2: { initTokenClient(options) {
  assert.equal(options.scope, scope);
  assert.equal(options.include_granted_scopes, false);
  return { requestAccessToken() { options.callback({ scope, access_token: "test-token" }); } };
}}}}};
const drive = await connect("test-client");
assert.equal(editorFor("png"), undefined);
for (const [extension, product, type, output] of [
  ["csv", "Sheets", "spreadsheet", "csv"],
  ["xls", "Sheets", "spreadsheet", "xlsx"],
  ["doc", "Docs", "document", "docx"],
  ["ppt", "Slides", "presentation", "pptx"],
]) {
  const editor = editorFor(extension);
  assert.equal(editor.name, product);
  const file = { extension, display_name: "sample." + extension };
  const mimeType = "application/vnd.google-apps." + type;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer test-token");
    if (options.method === "POST") {
      assert.equal(JSON.parse(options.body).mimeType, mimeType);
      return new Response(null, {headers: {Location: "https://www.googleapis.com/upload/test"}});
    }
    if (options.method === "PUT") {
      assert.equal(await options.body.text(), "original");
      return Response.json({id:"test-doc", mimeType});
    }
    assert.match(url, /files\/test-doc\/export\?mimeType=/);
    return new Response("edited");
  };
  const id = await drive.importFile(file, new Blob(["original"]), editor);
  const edited = await drive.exportFile(id, file, editor);
  assert.equal(edited.name, "sample." + output);
  assert.equal(await edited.text(), "edited");
}
globalThis.fetch = async () => new Response(null, {headers:{Location:"https://other.invalid/upload"}});
await assert.rejects(drive.importFile({display_name:"x.csv", extension:"csv"}, new Blob(["row"]), editorFor("csv")), /Unexpected/);
console.log("Google editor routing and mocked Drive import/export passed");
