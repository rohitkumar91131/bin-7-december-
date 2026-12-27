import { closeModal, openModal } from "./motion.js";

let activeCancel = null;

/**
 * Shows the shared custom delete confirmation modal above all overlays.
 * Resolves to `true` only when the user explicitly confirms deletion.
 */
export function askDeleteConfirm({
  title = "Are you sure you want to delete?",
  message = "This item will be deleted. Are you sure you want to continue?",
  confirmLabel = "Yes, delete",
  cancelLabel = "Cancel",
} = {}) {
  const modal = document.querySelector("#deleteConfirmModal");
  const titleEl = document.querySelector("#deleteConfirmTitleText");
  const textEl = document.querySelector("#deleteConfirmText");
  const yesBtn = document.querySelector("#deleteConfirmYes");
  const yesText = document.querySelector("#deleteConfirmYesText");
  const cancelBtn = document.querySelector("#deleteConfirmCancel");

  if (!modal || !yesBtn || !cancelBtn) {
    return Promise.resolve(
      typeof window !== "undefined" && typeof window.confirm === "function"
        ? window.confirm(`${title}\n\n${message}`)
        : false,
    );
  }

  if (activeCancel) activeCancel();

  if (titleEl) titleEl.textContent = title;
  if (textEl) textEl.textContent = message;
  if (yesText) yesText.textContent = confirmLabel;
  else yesBtn.textContent = confirmLabel;
  cancelBtn.textContent = cancelLabel;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (confirmed) => {
      if (settled) return;
      settled = true;
      if (activeCancel === onCancel) activeCancel = null;
      closeModal(modal);
      yesBtn.removeEventListener("click", onConfirm);
      cancelBtn.removeEventListener("click", onCancel);
      modal.removeEventListener("click", onBackdrop);
      document.removeEventListener("keydown", onKeydown, true);
      resolve(confirmed);
    };
    const onConfirm = () => finish(true);
    const onCancel = () => finish(false);
    const onBackdrop = (event) => {
      if (event.target === modal) onCancel();
    };
    const onKeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    activeCancel = onCancel;
    openModal(modal, { onBack: onCancel });
    yesBtn.addEventListener("click", onConfirm);
    cancelBtn.addEventListener("click", onCancel);
    modal.addEventListener("click", onBackdrop);
    document.addEventListener("keydown", onKeydown, true);
    cancelBtn.focus();
  });
}
