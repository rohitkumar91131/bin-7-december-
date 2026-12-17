// Scan UTF-8 bytes so page offsets remain valid even for multibyte characters.
const separators = [",", ";", "\t", "|"];
const decoder = new TextDecoder();

function separatorFor(line) {
  const counts = new Map(separators.map(s => [s, 0]));
  let quoted = false;
  for (const char of line) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && counts.has(char)) counts.set(char, counts.get(char) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

function cells(line, separator) {
  const result = [];
  let value = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && char === separator) {
      result.push(value);
      if (result.length >= 4096) throw new Error("Too many columns for the CSV viewer.");
      value = "";
    } else value += char;
  }
  result.push(value);
  return result;
}

export async function csvPage(blob, offset = 0, separator, limit = 100) {
  const rows = [];
  let start = offset, quoted = false, count = 0;
  const chunks = [];
  function record(end) {
    const line = chunks.map((part, index) => decoder.decode(part, { stream: index < chunks.length - 1 })).join("");
    chunks.length = 0;
    start = end;
    if (!line.trim()) return;
    separator ??= separatorFor(line);
    const row = cells(line, separator);
    count += row.length;
    rows.push(row);
  }
  const block = 65536;
  for (let pos = offset; pos < blob.size; pos += block) {
    const bytes = new Uint8Array(await blob.slice(pos, pos + block).arrayBuffer());
    let from = 0;
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 34) quoted = !quoted;
      if (quoted || (bytes[i] !== 10 && bytes[i] !== 13)) continue;
      chunks.push(bytes.subarray(from, i));
      if (bytes[i] === 13 && bytes[i + 1] === 10) i++;
      from = i + 1;
      record(pos + from);
      if (rows.length >= limit || count >= 8000 || start - offset >= 2 ** 20 && rows.length) {
        return { rows, separator, next: start < blob.size ? start : null };
      }
    }
    if (from < bytes.length) chunks.push(bytes.subarray(from));
    if (pos + bytes.length - start > 4 * 1024 * 1024) throw new Error("CSV row exceeds the 4 MiB viewer limit.");
  }
  if (chunks.length) record(blob.size);
  return { rows, separator, next: null };
}

export async function csvThumbnail(blob) {
  const { rows } = await csvPage(blob.slice(0, 65536), 0, undefined, 7);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 480;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#f1f8f6"; ctx.fillRect(0, 0, 480, 480);
  ctx.font = "bold 28px system-ui"; ctx.fillStyle = "#116751"; ctx.fillText("CSV", 20, 91);
  const width = 444 / Math.min(3, Math.max(1, ...rows.map(row => row.length)));
  rows.forEach((row, i) => {
    ctx.fillStyle = i === 0 ? "#116751" : i % 2 ? "#ffffff" : "#dcf0eb";
    ctx.fillRect(18, 110 + i * 46, 444, 46);
    ctx.font = "20px system-ui";
    ctx.fillStyle = i ? "#152d29" : "#ffffff";
    row.slice(0, 3).forEach((value, j) => ctx.fillText(value.slice(0, 18), 26 + j * width, 140 + i * 46, width - 16));
  });
  return new Promise((resolve, reject) => canvas.toBlob(data => data ? resolve(data) : reject(new Error("CSV preview failed"))));
}

export function showCsv(container, blob) {
  const viewer = document.createElement("div");
  container.replaceChildren(viewer);
  container.classList.remove("hidden");
  const pages = [{ offset: 0, number: 1 }];
  let separator, header;
  async function render(index) {
    const { offset, number } = pages[index];
    viewer.textContent = "Reading CSV…";
    try {
      const page = await csvPage(blob, offset, separator, index === 0 ? 101 : 100);
      if (!viewer.isConnected) return;
      separator = page.separator;
      if (!index) header = page.rows.shift();
      if (!header) { viewer.textContent = "This CSV is empty."; return; }
      const rows = page.rows;
      const columns = Math.max(header.length, ...rows.map(row => row.length));
      const controls = document.createElement("div");
      controls.className = "csv-controls";
      const previous = document.createElement("button"), next = document.createElement("button");
      previous.textContent = "Previous"; next.textContent = "Next";
      previous.disabled = index === 0;
      next.disabled = page.next === null;
      previous.onclick = () => render(index - 1);
      next.onclick = () => {
        pages[index + 1] = { offset: page.next, number: number + rows.length };
        render(index + 1);
      };
      controls.append(previous, rows.length ? `Rows ${number}–${number + rows.length - 1}` : "No data rows", next);
      const scroll = document.createElement("div");
      scroll.className = "csv-scroll";
      scroll.tabIndex = 0;
      const table = document.createElement("table");
      const head = table.createTHead().insertRow();
      for (let col = 0; col < columns; col++) {
        const th = document.createElement("th");
        th.textContent = header[col] || `Column ${col + 1}`;
        head.append(th);
      }
      const body = table.createTBody();
      for (const row of rows) {
        const tr = body.insertRow();
        for (const value of row) tr.insertCell().textContent = value;
      }
      scroll.append(table);
      viewer.replaceChildren(controls, scroll);
    } catch (error) {
      viewer.textContent = error.message;
    }
  }
  render(0);
}
