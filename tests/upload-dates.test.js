import assert from "node:assert/strict";
import test from "node:test";
import { firstBinId, mergeUploadDate, resolveUploadDates } from "../src/upload-dates.js";

const old = Date.parse("2026-12-07T11:07:00+05:30");
const recent = Date.parse("2026-12-25T05:08:43+05:30");
const parts = [3, 1, 2].map(number => ({ part_number: number, telegram_message_id: 50 + number }));

test("December 25 metadata for a December 7 multipart video uses the first Bin message", async () => {
  const file = { file_id: "video", parts, uploaded_at: recent };
  assert.equal(firstBinId(file), 51);
  const saved = [];
  await resolveUploadDates([file], async ids => {
    assert.deepEqual(ids, [51]);
    return [{ id: 51, date: old / 1000, media: {} }];
  }, updates => saved.push(...updates));
  assert.deepEqual(saved, [{ fileId: "video", id: 51, time: old }]);
  const updated = { parts };
  mergeUploadDate(updated, { ...file, uploaded_at: old, dated_bin_id: 51 }, recent);
  assert.equal(updated.uploaded_at, old);
  assert.equal(await resolveUploadDates([updated], () => assert.fail("cached")), 0);
});

test("copies share a lookup, missing messages stay retryable and thumbnail updates preserve the existing date", async () => {
  const list = [{ file_id: "first", parts }, { file_id: "copy", parts }, { file_id: "missing", parts: [{ telegram_message_id: 52 }] }];
  const saved = [];
  await resolveUploadDates(list, async ids => {
    assert.deepEqual(ids, [51, 52]);
    return [{ id: 51, date: new Date(old), media: {} }, undefined];
  }, batch => saved.push(...batch));
  assert.deepEqual(saved.map(item => item.fileId), ["first", "copy"]);
  const file = { parts };
  mergeUploadDate(file, { uploaded_at: old }, 0);
  assert.equal(file.uploaded_at, old);
  mergeUploadDate(file, { uploaded_at: old }, recent);
  assert.equal(file.uploaded_at, old);
});
