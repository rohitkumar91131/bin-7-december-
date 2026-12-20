const dateFormat = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
  second: "2-digit", timeZone: "Asia/Kolkata", timeZoneName: "short",
});

function fileDate(ms) {
  return ms > 0 && Number.isFinite(new Date(ms).getTime()) ? dateFormat.format(ms) : "Not available";
}

// EXIF stores camera wall time, often without a time zone. Don't shift it to the viewer's zone.
function cameraDate({ DateTimeOriginal, OffsetTimeOriginal }) {
  const match = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)$/.exec(DateTimeOriginal);
  if (!match) return "Not available";
  const [, year, month, day, time] = match;
  const iso = `${year}-${month}-${day}T${time}`;
  const date = new Date(iso + "Z");
  if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(iso)) return "Not available";
  const offset = /^[+-]\d\d:\d\d$/.test(OffsetTimeOriginal) ? `UTC${OffsetTimeOriginal}` : "camera time";
  const label = date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `${label}, ${time} (${offset})`;
}

function positive(number) {
  return Number.isFinite(number) && number > 0;
}

export function setupPhotoDetails(container, file, blob) {
  const panel = document.createElement("details");
  panel.innerHTML = `<summary><span aria-hidden="true">ⓘ</span> Photo Details</summary>
    <dl></dl><p role="status"></p>`;
  container.replaceChildren(panel);
  const list = panel.querySelector("dl");
  const status = panel.querySelector("p");
  let tags = {};
  let width, height;

  function row(label, value) {
    if (!value) return;
    const key = document.createElement("dt");
    const data = document.createElement("dd");
    key.textContent = label;
    data.textContent = value;
    list.append(key, data);
    return data;
  }

  function render() {
    list.replaceChildren();
    row("Date taken", cameraDate(tags));
    row("Camera", [tags.Make, tags.Model].filter(Boolean).join(" · "));
    row("Lens", [tags.LensMake, tags.LensModel].filter(Boolean).join(" · "));
    if (positive(tags.FocalLength)) row("Focal length", `${tags.FocalLength} mm`);
    if (positive(tags.FNumber)) row("Aperture", `ƒ/${tags.FNumber}`);
    if (positive(tags.ISO)) row("ISO", tags.ISO);
    const t = tags.ExposureTime;
    if (positive(t)) row("Shutter speed", t < 1 && Number.isInteger(1 / t) ? `1/${1 / t} s` : `${t} s`);
    const w = width || tags.ExifImageWidth || tags.ImageWidth;
    const h = height || tags.ExifImageHeight || tags.ImageHeight;
    if (positive(w) && positive(h)) {
      const mp = w * h / 1e6;
      row("Resolution", `${w} × ${h} px · ${mp < 0.1 ? "<0.1" : mp.toFixed(1)} MP`);
    }
    const { latitude, longitude } = tags;
    if (Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
        Number.isFinite(longitude) && Math.abs(longitude) <= 180) {
      const coordinates = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
      const link = document.createElement("a");
      link.textContent = "Open in Google Maps";
      link.href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(coordinates);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      row("Location", coordinates).append(document.createElement("br"), link);
    }
    row("Last modified", fileDate(Number(file.mtime_ns) / 1e6));
    row("Uploaded", fileDate(Number(file.uploaded_at)));
  }

  let requested = false;
  panel.ontoggle = async () => {
    if (!panel.open || requested) return;
    requested = true;
    render();
    if (!blob) {
      status.textContent = "Camera details require the original photo to load.";
      return;
    }
    status.textContent = "Reading photo metadata…";
    try {
      const { parse } = await import("exifr");
      tags = await parse(blob, { reviveValues: false }) || {};
      status.textContent = Object.keys(tags).length ? "" : "No camera metadata found.";
      render();
    } catch {
      status.textContent = "Couldn’t read camera metadata from this photo.";
    }
  };
  return (w, h) => {
    width = w;
    height = h;
    if (requested) render();
  };
}
