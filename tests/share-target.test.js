import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  classifySharedPayload,
  detectVideoPlatform,
  extractShareRequestFromLocation,
  extractUrlsFromText,
} from "../src/share-target.js";

test("manifest.webmanifest declares a valid POST multipart PWA share_target", () => {
  const manifest = JSON.parse(readFileSync(resolve("public/manifest.webmanifest"), "utf8"));
  assert.equal(manifest.share_target?.action, "/share-target");
  assert.equal(manifest.share_target?.method, "POST");
  assert.equal(manifest.share_target?.enctype, "multipart/form-data");
  assert.equal(manifest.share_target?.params?.title, "title");
  assert.equal(manifest.share_target?.params?.text, "text");
  assert.equal(manifest.share_target?.params?.url, "url");
  const mediaGroup = manifest.share_target?.params?.files?.find((entry) => entry.name === "media");
  assert.ok(mediaGroup, "Expected media file group in share_target");
  assert.ok(mediaGroup.accept.includes("image/*"));
  assert.ok(mediaGroup.accept.includes("video/*"));
  assert.ok(mediaGroup.accept.includes("application/pdf"));
  assert.ok(!mediaGroup.accept.includes("*/*"), "Avoid */* in WebAPK accept list");
});

test("extractUrlsFromText extracts clean deduplicated HTTP(S) URLs", () => {
  const urls = extractUrlsFromText(
    "Watch this reel: https://www.instagram.com/reel/ABC123/?igsh=xyz! And https://youtu.be/dQw4w9WgXcQ).",
  );
  assert.deepEqual(urls, [
    "https://www.instagram.com/reel/ABC123/?igsh=xyz",
    "https://youtu.be/dQw4w9WgXcQ",
  ]);
});

test("detectVideoPlatform recognizes Instagram and YouTube hosts only", () => {
  assert.equal(detectVideoPlatform("https://www.instagram.com/reel/xyz/"), "instagram");
  assert.equal(detectVideoPlatform("https://instagr.am/p/xyz"), "instagram");
  assert.equal(detectVideoPlatform("https://m.instagram.com/p/xyz"), "instagram");
  assert.equal(detectVideoPlatform("https://youtu.be/abc123"), "youtube");
  assert.equal(detectVideoPlatform("https://m.youtube.com/watch?v=abc123"), "youtube");
  assert.equal(detectVideoPlatform("https://music.youtube.com/watch?v=abc123"), "youtube");
  assert.equal(detectVideoPlatform("https://example.com/video"), null);
  assert.equal(detectVideoPlatform("javascript:alert(1)"), null);
});

test("classifySharedPayload routes Android YouTube/Instagram text shares to video-url", () => {
  const result = classifySharedPayload({
    title: "Funny Mr Bean clip",
    text: "Check this out https://youtube.com/shorts/abcDEF123?feature=share",
    url: "",
    files: [],
  });
  assert.equal(result.kind, "video-url");
  assert.equal(result.platform, "youtube");
  assert.equal(result.videoUrl, "https://youtube.com/shorts/abcDEF123?feature=share");
});

test("classifySharedPayload prioritizes non-empty files for Telegram upload", () => {
  const files = [
    { name: "photo.jpg", size: 2048, type: "image/jpeg" },
    { name: "empty.txt", size: 0, type: "text/plain" },
    { name: "invoice.pdf", size: 8192, type: "application/pdf" },
  ];
  const result = classifySharedPayload({ title: "Receipt", files });
  assert.equal(result.kind, "files");
  assert.equal(result.files.length, 2);
  assert.equal(result.files[0].name, "photo.jpg");
  assert.equal(result.files[1].name, "invoice.pdf");
});

test("classifySharedPayload turns generic links or text into a clean Work task draft", () => {
  const result = classifySharedPayload({
    title: "Flight booking confirmation",
    text: "PNR AB12CD — boarding at 6:30 PM",
    url: "https://example.com/booking/123",
  });
  assert.equal(result.kind, "note");
  assert.equal(result.taskTitle, "Flight booking confirmation");
  assert.equal(result.taskNotes, "PNR AB12CD — boarding at 6:30 PM\n\nhttps://example.com/booking/123");
});

test("classifySharedPayload returns empty when nothing usable was shared", () => {
  assert.equal(classifySharedPayload({ title: "  ", text: "", url: "", files: [] }).kind, "empty");
});

test("extractShareRequestFromLocation consumes ?share=<id> and cleans URL", () => {
  let replaced = null;
  const hist = { state: null, replaceState: (_s, _t, url) => { replaced = url; } };
  const req = extractShareRequestFromLocation(
    { pathname: "/", search: "?share=abc-123&tab=work", hash: "" },
    hist,
  );
  assert.deepEqual(req, { type: "id", id: "abc-123" });
  assert.equal(replaced, "/?tab=work");
});

test("extractShareRequestFromLocation handles fallback GET /share-target query params", () => {
  let replaced = null;
  const hist = { state: null, replaceState: (_s, _t, url) => { replaced = url; } };
  const req = extractShareRequestFromLocation(
    { pathname: "/share-target", search: "?title=Reel&url=https%3A%2F%2Fyoutu.be%2Fxyz", hash: "" },
    hist,
  );
  assert.deepEqual(req, {
    type: "inline",
    payload: { title: "Reel", text: "", url: "https://youtu.be/xyz", files: [] },
  });
  assert.equal(replaced, "/");
});
