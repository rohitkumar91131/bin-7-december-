import test from "node:test";
import assert from "node:assert/strict";
import { editLikes, migrateLikes, syncChannel } from "../src/likes-sync.js";

function device(messages, data = migrateLikes()) {
  return {
    data,
    read: async () => structuredClone(data),
    update: async change => { change(data); return structuredClone(data); },
    client: {
      getMessages: async (_, { minId, offsetId, limit }) =>
        messages.filter(m => m.id > minId && (!offsetId || m.id < offsetId)).slice(0, limit),
      sendMessage: async (_, { message }) => messages.unshift({ id: messages.length + 1, message }),
    },
  };
}

test("two devices exchange likes and unlikes, including local-only likes and full repair", async () => {
  const messages = [];
  const a = device(messages, migrateLikes(["photo"])), b = device(messages);
  await syncChannel(a);
  await syncChannel(b);
  assert.equal(b.data.records.get("photo").liked, true);
  editLikes(b.data, [["photo", false], ["video", true]]);
  await syncChannel(b);
  await syncChannel(a);
  assert.equal(a.data.records.get("photo").liked, false);
  assert.equal(a.data.records.get("video").liked, true);
  a.data.records.clear();
  await syncChannel(a, true);
  assert.equal(a.data.records.get("video").liked, true);
  assert.equal(messages.length, 3);
});

test("offline retries and changes made during a send survive acknowledgement", async () => {
  const messages = [], a = device(messages);
  editLikes(a.data, [["x", true]]);
  const send = a.client.sendMessage;
  a.client.sendMessage = async () => { throw Error("offline"); };
  await assert.rejects(syncChannel(a), /offline/);
  assert.equal(a.data.pending.size, 1);
  a.client.sendMessage = async (...args) => {
    editLikes(a.data, [["x", false]]);
    await send(...args);
  };
  await syncChannel(a);
  assert.equal(a.data.pending.get("x").liked, false);
  a.client.sendMessage = send;
  await syncChannel(a);
  const b = device(messages);
  await syncChannel(b);
  assert.equal(b.data.records.get("x").liked, false);
});

test("failed legacy downloads keep the cursor retryable across multiple pages", async () => {
  const messages = Array.from({ length: 102 }, (_, i) => ({ id: 102 - i }));
  Object.assign(messages.at(-1), { media: {}, file: { name: "like-a.json" } });
  const a = device(messages, migrateLikes(["a"]));
  a.client.downloadMedia = async () => null;
  await assert.rejects(syncChannel(a), /download/);
  assert.equal(a.data.cursor, 0);
  a.client.downloadMedia = async () => Buffer.from(JSON.stringify({
    schema: "bean-gallery-like-v1", event: { file_id: "a", liked: false, updated_at: 5 },
  }));
  await syncChannel(a);
  assert.equal(a.data.records.get("a").liked, false);
  assert.equal(a.data.cursor, 102);
  assert.equal(messages.length, 102);
});
