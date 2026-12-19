// Keep the prepared File alive only while this dialog is open. A long download
// can outlast the browser's user activation and require a fresh tap.
export async function shareOriginal(name, load, download) {
  const dialog = document.createElement("dialog");
  dialog.className = "share-dialog";
  dialog.setAttribute("aria-label", "Share file");
  dialog.innerHTML = `<strong></strong><p role="status">Preparing original…</p>
    <div><button class="secondary" type="button">Cancel</button>
    <button type="button" hidden>Share</button></div>`;
  dialog.querySelector("strong").textContent = name;
  const status = dialog.querySelector("p");
  const [cancel, action] = dialog.querySelectorAll("button");
  cancel.onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();

  let original;
  function offerDownload(message) {
    status.textContent = message;
    action.hidden = false;
    action.textContent = "Download";
    action.onclick = () => {
      dialog.close();
      download(original);
    };
  }

  async function send(retry) {
    action.hidden = true;
    try {
      await navigator.share({ files: [original] });
      dialog.close();
    } catch (error) {
      if (error.name === "AbortError") dialog.close();
      else if (!retry && error.name === "NotAllowedError") ready();
      else offerDownload("Your device couldn't share this file. Download it to share from Files.");
    }
  }

  function ready() {
    status.textContent = "Original ready. Tap Share to choose an app.";
    action.hidden = false;
    action.onclick = () => send(true);
  }

  if (!navigator.share || !navigator.canShare) {
    offerDownload("This browser can't share files directly. Download and share from Files.");
    return;
  }
  try {
    const blob = await load(message => { status.textContent = message; }, () => dialog.open);
    if (!dialog.open) return;
    original = new File([blob], name, { type: blob.type });
    if (!navigator.canShare({ files: [original] })) {
      offerDownload("This file type or size can't be shared directly. Download and share from Files.");
    } else if (navigator.userActivation?.isActive === false || document.hidden) {
      ready();
    } else {
      await send(false);
    }
  } catch (error) {
    status.textContent = `Couldn't prepare this file. ${error.message}`;
    cancel.textContent = "Close";
  }
}
