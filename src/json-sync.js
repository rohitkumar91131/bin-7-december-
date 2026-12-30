// Paginated JSON catch-up and resumable Home-index repair helpers.
// Shared between the main gallery app and the background service worker.

export async function catchUpJsonChannel({
  fetchPage,
  processPage,
  getCursor,
  saveCursor,
  pageSize = 100,
  recentWindow = 100,
  maxBackfillPages = 50,
  shouldContinue = () => true,
  onProgress,
}) {
  let cursor = Number(await getCursor() || 0);
  let scanned = 0;
  let imported = 0;

  // 1. Walk forward from liveCursor without a 60-message cap so bulk uploads never leave a gap.
  if (cursor > 0) {
    while (shouldContinue()) {
      const page = Array.from(await fetchPage({ minId: cursor, limit: pageSize, reverse: true }));
      const fresh = page
        .filter((message) => Number(message?.id) > cursor)
        .sort((a, b) => Number(a.id) - Number(b.id));
      if (!fresh.length) break;
      const result = await processPage(fresh);
      const pageImported = typeof result === "number" ? result : Number(result?.imported || 0);
      const maxInFresh = Math.max(...fresh.map((message) => Number(message.id)));
      const partialStop = typeof result === "object" && result !== null && result.lastProcessedId !== undefined;
      const reachedId = partialStop ? Number(result.lastProcessedId || 0) : maxInFresh;
      imported += pageImported;
      scanned += fresh.length;
      const prevCursor = cursor;
      const nextCursor = Math.max(cursor, reachedId);
      if (nextCursor > cursor) {
        cursor = nextCursor;
        await saveCursor(cursor);
      }
      onProgress?.({ phase: "catchup", scanned, imported, cursor });
      if (page.length < pageSize || nextCursor <= prevCursor || (partialStop && reachedId < maxInFresh)) break;
    }
  }

  // 2. Check the newest window and step backward automatically if unprocessed manifests
  //    are found (e.g. healing a gap created before paginated catch-up existed).
  if (recentWindow > 0 && maxBackfillPages > 0) {
    let offsetId = 0;
    let pages = 0;
    while (shouldContinue() && pages < maxBackfillPages) {
      const page = Array.from(await fetchPage({ limit: recentWindow, ...(offsetId ? { offsetId } : {}) }));
      if (!page.length) break;
      pages++;
      const ids = page.map((message) => Number(message?.id)).filter((id) => Number.isSafeInteger(id) && id > 0);
      if (!ids.length) break;
      const newestInPage = Math.max(...ids);
      const oldestInPage = Math.min(...ids);
      const result = await processPage(page.slice().reverse());
      const pageImported = typeof result === "number" ? result : Number(result?.imported || 0);
      const pagePending = typeof result === "number" ? result : Number(result?.pending || 0);
      const partialStop = typeof result === "object" && result !== null && result.lastProcessedId !== undefined;
      const reachedInPage = partialStop ? Number(result.lastProcessedId || 0) : newestInPage;
      imported += pageImported;
      scanned += page.length;
      if (reachedInPage > cursor) {
        cursor = reachedInPage;
        await saveCursor(cursor);
      }
      onProgress?.({ phase: "recent", scanned, imported, cursor });
      if (!pagePending || page.length < recentWindow || (partialStop && reachedInPage < newestInPage)) break;
      if (offsetId && oldestInPage >= offsetId) break;
      offsetId = oldestInPage;
    }
  }

  return { scanned, imported, cursor };
}

export async function runResumableHomeRepair({
  files,
  homeId,
  getCursor,
  saveCursor,
  markDone,
  lookupBatch,
  inspectEditedMessage,
  isMissingHomeManifest,
  markStaleFiles,
  batchSize = 100,
  shouldContinue = () => true,
}) {
  const candidates = [];
  for (const file of files) {
    if (file.stale_manifest) continue;
    const homeIds = new Set();
    for (const part of file.parts || []) {
      const mid = Number(part.manifest_message_id || 0);
      if ((!part.manifest_chat_id || part.manifest_chat_id === homeId) && Number.isSafeInteger(mid) && mid > 0) {
        homeIds.add(mid);
      }
    }
    if (!homeIds.size) continue;
    candidates.push({ file, homeIds: [...homeIds], maxId: Math.max(...homeIds) });
  }

  const cursor = Number(await getCursor() || 0);
  const remaining = candidates
    .filter((entry) => entry.maxId > cursor)
    .sort((a, b) => a.maxId - b.maxId);

  if (!remaining.length) {
    if (shouldContinue()) await markDone();
    return { checkedIds: 0, staleCount: 0, completed: true };
  }

  // Group files that share the same maxId so checkpoints never split a boundary ID.
  const groups = [];
  for (const entry of remaining) {
    const last = groups.at(-1);
    if (last && last.maxId === entry.maxId) {
      last.files.push(entry.file);
      for (const id of entry.homeIds) last.homeIds.add(id);
    } else {
      groups.push({ maxId: entry.maxId, files: [entry.file], homeIds: new Set(entry.homeIds) });
    }
  }

  // Pack consecutive groups into chunks of up to batchSize unique manifest IDs.
  const chunks = [];
  let current = null;
  for (const group of groups) {
    if (!current) {
      current = { maxId: group.maxId, files: [...group.files], homeIds: new Set(group.homeIds) };
      continue;
    }
    let added = 0;
    for (const id of group.homeIds) if (!current.homeIds.has(id)) added++;
    if (current.homeIds.size + added <= batchSize) {
      current.maxId = group.maxId;
      current.files.push(...group.files);
      for (const id of group.homeIds) current.homeIds.add(id);
    } else {
      chunks.push(current);
      current = { maxId: group.maxId, files: [...group.files], homeIds: new Set(group.homeIds) };
    }
  }
  if (current) chunks.push(current);

  let checkedIds = 0;
  let staleCount = 0;
  for (const chunk of chunks) {
    if (!shouldContinue()) return { checkedIds, staleCount, completed: false };
    const messages = new Map();
    const allIds = [...chunk.homeIds];
    for (let i = 0; i < allIds.length; i += batchSize) {
      if (!shouldContinue()) return { checkedIds, staleCount, completed: false };
      const batch = allIds.slice(i, i + batchSize);
      const result = Array.from(await lookupBatch(batch));
      if (result.length !== batch.length) throw new Error("Incomplete Telegram lookup");
      for (const id of batch) messages.set(id, null);
      for (const message of result) {
        if (!message) continue;
        if (message.editDate && message.message === "Mr. bean remaining file records" && inspectEditedMessage) {
          const remainingPartIds = await inspectEditedMessage(message);
          if (remainingPartIds instanceof Set) {
            messages.set(Number(message.id), remainingPartIds);
            continue;
          }
        }
        messages.set(Number(message.id), true);
      }
      checkedIds += batch.length;
    }
    if (!shouldContinue()) return { checkedIds, staleCount, completed: false };
    const stale = chunk.files.filter((file) => isMissingHomeManifest(file, homeId, messages));
    if (stale.length) {
      await markStaleFiles(stale, messages);
      staleCount += stale.length;
    }
    await saveCursor(chunk.maxId);
  }

  if (shouldContinue()) {
    await markDone();
    return { checkedIds, staleCount, completed: true };
  }
  return { checkedIds, staleCount, completed: false };
}
