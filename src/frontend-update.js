function versionLabel(version) {
  return "v" + [version.slice(0, 4), version.slice(4, 6), version.slice(6, 8), version.slice(8)].join(".");
}

export function bindFrontendUpdate({ busy, toast }) {
  const button = document.querySelector("#frontendUpdate");
  const status = document.querySelector("#frontendUpdateStatus");
  const current = __FRONTEND_VERSION__;
  document.querySelector("#frontendVersion").textContent = "Current " + versionLabel(current);

  async function check(apply = false) {
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = "Checking…";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch("/frontend-release.json", { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("Release unavailable");
      const { version } = await response.json();
      if (typeof version !== "string" || !/^\d{14}$/.test(version)) throw new Error("Invalid release");
      const available = version > current;
      button.classList.toggle("update-available", available);
      if (!available) {
        status.textContent = "Up to date · Check again";
        return;
      }
      status.textContent = "Update now · " + versionLabel(version);
      if (!apply) return;
      if (busy()) {
        toast("Wait for the current transfer or sync to finish, then tap Update now.", "error");
        return;
      }
      // A normal reload also triggers gallery view restoration and service worker registration.
      status.textContent = "Updating…";
      window.location.reload();
    } catch {
      button.classList.remove("update-available");
      status.textContent = "Check failed · Tap to retry";
    } finally {
      clearTimeout(timeout);
      button.disabled = false;
    }
  }

  button.addEventListener("click", () => check(button.classList.contains("update-available")));
  return check;
}
