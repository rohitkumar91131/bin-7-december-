export function platform(ua = navigator.userAgent) {
  if (/Android/i.test(ua)) return "android";
  if (/Windows/i.test(ua)) return "windows";
  return /Mac/i.test(ua) ? "mac" : "linux";
}

export const autoBackupOn = "loginctl enable-linger && systemctl --user enable --now --no-block bean-uploader.service";
export const autoBackupOff = "systemctl --user disable --now bean-uploader.service";

export function runCommand() {
  return 'python3 -I "$HOME/.bean-uploader/uploader.zip"';
}

export const localFolderPickerCommand = `systemctl --user stop bean-uploader.service && (trap 'systemctl --user start bean-uploader.service' EXIT; ${runCommand()} --folders --web-picker)`;

export function bindSettingsHold(button, toggle, copy) {
  let press;
  let held = false;
  function cancel() {
    clearTimeout(press?.timer);
    press = null;
  }

  button.addEventListener("contextmenu", event => event.preventDefault());
  button.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    cancel();
    held = false;
    const { pointerId, clientX, clientY } = event;
    button.setPointerCapture(pointerId);
    const timer = setTimeout(() => {
      held = true;
      copy();
    }, 2000);
    press = { pointerId, clientX, clientY, timer };
  });
  button.addEventListener("pointermove", event => {
    if (press?.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > 12) {
      cancel();
      held = true; // A drag must not open the menu on release.
    }
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    button.addEventListener(type, event => {
      if (press?.pointerId === event.pointerId) cancel();
    });
  }
  window.addEventListener("blur", cancel);
  button.addEventListener("click", event => {
    if (!held || event.detail === 0) toggle();
    held = false;
  });
}
