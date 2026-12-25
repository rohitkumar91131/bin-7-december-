import "./occasion-icons.js";
import { autoBackupOn, autoBackupOff, platform, runCommand } from "./run-command.js";
const { version, sha256 } = __UPLOADER_RELEASE__;
const $ = (selector) => document.querySelector(selector);
const site = location.origin;
const systems = {
  android: ["python", "Open Termux. The command installs Python, FFmpeg and Poppler and requests shared storage access. Tap Allow when prompted.", "/sdcard/DCIM"],
  windows: ["py -3", "Open PowerShell with Python 3.10+ and the Python launcher installed. If python3 is unavailable, run Set-Alias python3 (py -3 -c 'import sys; print(sys.executable)') in this window first.", "C:\\Users\\YourName\\Pictures"],
  mac: ["python3", "Open Terminal with Python 3.10+ installed. Allow access to your selected folders when prompted.", "/Users/yourname/Pictures"],
  linux: ["python3", "Open a terminal with Python 3.10+ installed.", "/home/yourname/Pictures"],
};

function command(container, label, text) {
  const box = document.createElement("div");
  box.className = "command";
  const title = document.createElement("strong");
  title.textContent = label;
  const copy = document.createElement("button");
  copy.textContent = "Copy";
  copy.setAttribute("aria-label", "Copy " + label);
  const code = document.createElement("code");
  code.textContent = text;
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = "Copied ✓";
      setTimeout(() => { copy.textContent = "Copy"; }, 1800);
    } catch {
      window.getSelection().selectAllChildren(code);
      copy.textContent = "Selected";
    }
  };
  box.append(title, copy, code);
  $(container).append(box);
}

function render(os) {
  const [python, requirements, example] = systems[os];
  for (const button of document.querySelectorAll("[data-os]")) {
    button.setAttribute("aria-pressed", String(button.dataset.os === os));
  }
  $("#requirements").textContent = requirements;
  $("#example").textContent = example;
  for (const id of ["#install", "#manual", "#commands", "#schedule", "#repairCommands"]) $(id).replaceChildren();
  $("#automaticBackup").hidden = os !== "linux";
  $("#automaticCommands").replaceChildren();
  if (os === "linux") {
    command("#automaticCommands", "Automatic backup ON", autoBackupOn);
    command("#automaticCommands", "Automatic backup OFF", autoBackupOff);
    command("#automaticCommands", "Watch current uploads", runCommand() + " --current-upload");
  }
  $("#termuxRepair").hidden = os !== "android";
  if (os === "android") {
    command("#repairCommands", "Update Termux packages", "pkg update && pkg upgrade");
    command("#repairCommands", "Repair if still broken", "apt install --reinstall libjxl ffmpeg && dpkg --configure -a");
    command("#repairCommands", "Verify FFmpeg", "ffmpeg -version && ffprobe -version");
  }
  const prefix = os === "android" ? "pkg update -y && pkg install -y python libjxl ffmpeg poppler && ffmpeg -version && ffprobe -version && termux-setup-storage && " : "";
  const run = runCommand();
  if (os === "android") {
    $("#scheduleHelp").textContent = "Termux cannot guarantee an exact midnight wake-up. Keep the session running or relaunch it to check for updates.";
  } else if (os === "windows") {
    $("#scheduleHelp").textContent = "Run in PowerShell to add a daily task for your signed-in Windows user. Remove it in Task Scheduler under Bean Uploader Update.";
    command("#schedule", "Register daily update", [
      "$python = py -3 -c 'import sys; print(sys.executable)'",
      `$action = New-ScheduledTaskAction -Execute $python -Argument ('-I "' + $HOME + '/.bean-uploader/uploader.zip" --check')`,
      "$trigger = New-ScheduledTaskTrigger -Daily -At '00:00'",
      "$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable",
      "Register-ScheduledTask -TaskName 'Bean Uploader Update' -Action $action -Trigger $trigger -Settings $settings",
    ].join("; "));
  } else {
    $("#scheduleHelp").textContent = "If cron is available, find the absolute path to Python. Open crontab -e and append the line below, replacing /path/to/python3 with that path. The computer must be awake. Remove that line to disable.";
    command("#schedule", "Find Python", "python3 -c 'import sys; print(sys.executable)'");
    command("#schedule", "Crontab entry", '0 0 * * * "/path/to/python3" -I "$HOME/.bean-uploader/uploader.zip" --check');
  }
  const bootstrap = [
    "import hashlib,sys,tempfile,urllib.request,subprocess,pathlib",
    "t=tempfile.TemporaryDirectory()",
    "p=pathlib.Path(t.name)/'bean-uploader.zip'",
    `b=urllib.request.urlopen('${site}/bean-uploader.zip',timeout=60).read(8388609)`,
    `hashlib.sha256(b).hexdigest()=='${sha256}' or sys.exit('Checksum mismatch. Refresh the guide.')`,
    "p.write_bytes(b)",
    `sys.exit(subprocess.call([sys.executable,'-I',str(p),'--install','${site}']))`,
  ].join("; ");
  command("#install", "Install and start", prefix + python + ' -I -c "' + bootstrap + '"');
  command("#manual", "Install local ZIP", prefix + python + " -I bean-uploader.zip --install " + site);
  for (const [label, flag] of [["Start or resume", ""], ["Scan once and exit", " --once"], ["Repair missing thumbnails", " --redo-thumbnails"], ["Change folders", " --folders"], ["Re-enter Telegram API credentials", " --credentials"], ["Check and install updates", " --check"], ["Force update after current upload", " --force-update"], ["Enable Ubuntu MongoDB sync every 10 minutes", " --enable-mongodb-sync"], ["Sync Telegram metadata and JSON to MongoDB now", " --sync-mongodb"]]) {
    command("#commands", label, run + flag);
  }
}

$("#release").textContent = "BEAN UPLOADER  /  V" + version;
$("#hash").textContent = sha256;
if (location.protocol !== "https:") $("#status").textContent = "Preview only. Open the deployed HTTPS site to install.";
for (const button of document.querySelectorAll("[data-os]")) button.onclick = () => render(button.dataset.os);
render(platform());
