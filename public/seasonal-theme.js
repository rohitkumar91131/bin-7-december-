(() => {
  const color = document.querySelector('meta[name="theme-color"]');
  const normal = color?.content;
  const REMOTE_STORAGE_KEY = "bean-remote-occasions-v1";
  const CUSTOM_THEME_VARS = [
    "--bg", "--panel", "--panel-raised", "--inset", "--input-bg", "--text", "--muted",
    "--line", "--accent", "--accent-hover", "--on-accent", "--secondary", "--page-gradient",
    "--brand-mark", "--sticky-bg", "--hover-line", "--brand-ring", "--brand-glow",
    "--accent-shadow", "--accent-shadow-strong", "--accent-line", "--folder-gradient",
    "--primary-gradient", "--occasion-bg-image", "--occasion-bg-opacity",
  ];
  let timer, lastPastDate, lastSignature;

  function loadRemoteOccasions() {
    try {
      const parsed = JSON.parse(localStorage.getItem(REMOTE_STORAGE_KEY) || "null");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function istEndTimestamp(dateStr) {
    return Date.parse(dateStr + "T00:00:00+05:30") + 86400000;
  }

  function spanDays(startStr, endStr) {
    return Math.max(1, Math.round((Date.parse(endStr + "T00:00:00Z") - Date.parse(startStr + "T00:00:00Z")) / 86400000) + 1);
  }

  function matchToday(item, today) {
    const start = item.startDate || item.date;
    const end = item.endDate || start;
    if (!start || !end) return null;
    const year = Number(today.slice(0, 4));
    if (item.repeatYearly) {
      const todayMd = today.slice(5);
      const startMd = start.slice(5);
      const endMd = end.slice(5);
      let activeStart, activeEnd;
      if (startMd <= endMd) {
        if (todayMd < startMd || todayMd > endMd) return null;
        activeStart = `${year}-${startMd}`;
        activeEnd = `${year}-${endMd}`;
      } else {
        // Year-wrapping yearly window (e.g. Dec 25 -> Jan 2)
        if (todayMd >= startMd) {
          activeStart = `${year}-${startMd}`;
          activeEnd = `${year + 1}-${endMd}`;
        } else if (todayMd <= endMd) {
          activeStart = `${year - 1}-${startMd}`;
          activeEnd = `${year}-${endMd}`;
        } else return null;
      }
      return {
        ...item,
        date: activeStart,
        startDate: activeStart,
        endDate: activeEnd,
        validUntil: istEndTimestamp(activeEnd),
        _span: spanDays(activeStart, activeEnd),
      };
    }
    if (today < start || today > end) return null;
    return {
      ...item,
      date: start,
      startDate: start,
      endDate: end,
      validUntil: istEndTimestamp(end),
      _span: spanDays(start, end),
    };
  }

  function latestEndedDate(item, today) {
    const start = item.startDate || item.date;
    const end = item.endDate || start;
    if (!start || !end) return null;
    if (!item.repeatYearly) return end < today ? end : null;
    const year = Number(today.slice(0, 4));
    const endMd = end.slice(5);
    const thisYearEnd = `${year}-${endMd}`;
    return thisYearEnd < today ? thisYearEnd : `${year - 1}-${endMd}`;
  }

  function applyDynamicTheme(pack) {
    const style = document.documentElement?.style;
    if (!style || typeof style.setProperty !== "function") return;
    for (const prop of CUSTOM_THEME_VARS) style.removeProperty(prop);
    const t = pack?.theme;
    if (!t || typeof t !== "object") return;
    const map = {
      "--bg": t.bg,
      "--panel": t.panel,
      "--panel-raised": t.panelRaised,
      "--inset": t.inset,
      "--input-bg": t.inputBg,
      "--text": t.text,
      "--muted": t.muted,
      "--line": t.line,
      "--accent": t.accent,
      "--accent-hover": t.accentHover,
      "--on-accent": t.onAccent,
      "--secondary": t.secondary,
      "--page-gradient": t.pageGradient,
      "--sticky-bg": t.bg,
      "--hover-line": t.accent,
      "--brand-ring": t.accent ? `${t.accent}88` : "",
      "--brand-glow": t.accent ? `${t.accent}30` : "",
      "--accent-shadow": t.accent ? `${t.accent}30` : "",
      "--accent-shadow-strong": t.accent ? `${t.accent}30` : "",
      "--accent-line": t.accent,
      "--folder-gradient": t.panelRaised && t.panel ? `linear-gradient(145deg, ${t.panelRaised}, ${t.panel})` : "",
      "--primary-gradient": t.accentHover && t.accent ? `linear-gradient(180deg, ${t.accentHover}, ${t.accent})` : "",
      "--brand-mark": t.brandMark ? JSON.stringify(String(t.brandMark)) : "",
      "--occasion-bg-opacity": t.backgroundOpacity != null ? String(t.backgroundOpacity) : "",
    };
    for (const [prop, val] of Object.entries(map)) {
      if (val) style.setProperty(prop, val);
    }
  }

  function resolve() {
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());
    const year = today.slice(0, 4);
    const builtin = [
      { date: "2027-01-01", startDate: "2027-01-01", endDate: "2027-01-01", repeatYearly: false, folder: "happy new year icons", occasion: "new-year", color: "#0B1023" },
      { date: "2027-01-26", startDate: "2027-01-26", endDate: "2027-01-26", repeatYearly: false, folder: "republic-day-2027-pack", occasion: "republic-day", color: "#0B1827" },
      { date: "2027-03-23", startDate: "2027-03-23", endDate: "2027-03-23", repeatYearly: false, folder: "holi-2027-pack", occasion: "holi", color: "#170F29" },
      { date: "2027-04-01", startDate: "2027-04-01", endDate: "2027-04-01", repeatYearly: false, folder: "april-fools-2027-pack", occasion: "april-fools", color: "#181127" },
      { date: `${year}-06-06`, startDate: `${year}-06-06`, endDate: `${year}-06-06`, repeatYearly: true, folder: "lust", occasion: "lust", color: "#2C202A" },
      { date: `${year}-07-11`, startDate: `${year}-07-11`, endDate: `${year}-07-11`, repeatYearly: true, folder: "loneliness", occasion: "loneliness", color: "#263142" },
      { date: "2027-10-29", startDate: "2027-10-29", endDate: "2027-10-29", repeatYearly: false, folder: "diwali-2027-pack", occasion: "diwali", color: "#20111C" },
      { date: "2026-12-25", startDate: "2026-12-25", endDate: "2026-12-25", repeatYearly: false, folder: "christmas theme icons", occasion: "christmas", color: "#091B16" },
    ];
    const mergedMap = new Map(builtin.map((item) => [item.occasion, item]));
    for (const remote of loadRemoteOccasions()) {
      if (!remote?.occasion) continue;
      const base = mergedMap.get(remote.occasion);
      mergedMap.set(remote.occasion, { ...(base || {}), ...remote });
    }
    const packs = [...mergedMap.values()];
    const activeMatches = packs
      .map((item) => matchToday(item, today))
      .filter(Boolean)
      .sort((a, b) => {
        // One-time special events (e.g. movie release) take priority over yearly repeating ones.
        if (Boolean(a.repeatYearly) !== Boolean(b.repeatYearly)) return a.repeatYearly ? 1 : -1;
        if (a._span !== b._span) return a._span - b._span;
        return String(b.startDate).localeCompare(String(a.startDate));
      });
    const todayPack = activeMatches[0] || null;
    const mostRecentPastPack = packs.reduce((latest, item) => {
      const ended = latestEndedDate(item, today);
      if (!ended) return latest;
      if (!latest || ended > latest._ended) {
        return { ...item, date: item.repeatYearly ? `${ended.slice(0, 4)}-${(item.startDate || item.date).slice(5)}` : (item.startDate || item.date), _ended: ended };
      }
      return latest;
    }, null);
    const preferenceKey = "bean-seasonal-stay-choice";
    let savedChoice = null;
    try { savedChoice = JSON.parse(localStorage.getItem(preferenceKey) || "null"); } catch {}

    let pack = todayPack;
    if (!pack && mostRecentPastPack && savedChoice?.date === mostRecentPastPack.date &&
        savedChoice.choice === "stay" && Number(savedChoice.expiresAt) > Date.now()) {
      pack = { ...mostRecentPastPack, validUntil: Number(savedChoice.expiresAt) };
    }

    if (window.setTimeout) {
      window.clearTimeout(timer);
      const midnight = Date.parse(today + "T00:00:00+05:30") + 86400000;
      const next = pack && !todayPack ? Math.min(midnight, Number(savedChoice.expiresAt)) : midnight;
      timer = window.setTimeout(resolve, next - Date.now() + 20);
    }
    const signature = JSON.stringify({
      occasion: pack?.occasion || null,
      date: pack?.date || null,
      endDate: pack?.endDate || null,
      folder: pack?.folder || null,
      musicFolder: pack?.musicFolder || null,
      theme: pack?.theme || null,
      icons: pack?.icons || null,
      tracks: pack?.tracks || null,
    });
    if (signature === lastSignature && window.beanSeasonalPack !== undefined &&
        lastPastDate === mostRecentPastPack?.date) return;
    lastSignature = signature;
    lastPastDate = mostRecentPastPack?.date;
    window.beanSeasonalPack = pack;
    document.querySelector(".seasonal-stay-overlay")?.remove();
    if (pack) {
      document.documentElement.dataset.occasion = pack.occasion;
      applyDynamicTheme(pack);
    } else {
      delete document.documentElement.dataset.occasion;
      applyDynamicTheme(null);
    }
    color?.setAttribute("content", pack?.theme?.themeColor ?? pack?.color ?? normal);
    window.dispatchEvent?.(new Event("bean-occasion"));

    if (!pack && mostRecentPastPack &&
        !(savedChoice?.date === mostRecentPastPack.date && savedChoice.choice === "no")) {
      const ask = () => {
        if (window.beanSeasonalPack) return;
        const overlay = document.createElement("div");
        overlay.className = "seasonal-stay-overlay";
        overlay.innerHTML = `<section class="seasonal-stay-dialog" role="dialog" aria-modal="true" aria-labelledby="seasonalStayTitle" aria-describedby="seasonalStayDescription">
          <div class="seasonal-stay-mark" aria-hidden="true">🎉</div>
          <h2 id="seasonalStayTitle">Keep the ${(mostRecentPastPack.name || mostRecentPastPack.occasion).replaceAll("-", " ")} icons?</h2>
          <p id="seasonalStayDescription">The occasion has ended. You can keep its icons a little longer.</p>
          <label class="seasonal-stay-days-label" for="seasonalStayDays">Keep for
            <span><input id="seasonalStayDays" type="number" min="1" max="30" value="3" inputmode="numeric"> days</span>
          </label>
          <div class="seasonal-stay-actions"><button type="button" class="secondary" data-seasonal-stay="no">No</button><button type="button" data-seasonal-stay="yes">Keep icons</button></div>
        </section>`;
        document.body.append(overlay);
        const daysInput = overlay.querySelector("#seasonalStayDays");
        overlay.querySelector('[data-seasonal-stay="no"]').addEventListener("click", () => {
          try { localStorage.setItem(preferenceKey, JSON.stringify({ date: mostRecentPastPack.date, choice: "no" })); } catch {}
          overlay.remove();
        });
        overlay.querySelector('[data-seasonal-stay="yes"]').addEventListener("click", () => {
          const days = Math.max(1, Math.min(30, Number.parseInt(daysInput.value, 10) || 3));
          try {
            localStorage.setItem(preferenceKey, JSON.stringify({
              date: mostRecentPastPack.date,
              choice: "stay",
              expiresAt: Date.now() + days * 24 * 60 * 60 * 1000,
            }));
          } catch {}
          resolve();
        });
        daysInput.addEventListener("change", () => {
          daysInput.value = String(Math.max(1, Math.min(30, Number.parseInt(daysInput.value, 10) || 3)));
        });
      };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ask, { once: true });
      else ask();
    }
  }

  window.beanApplyRemoteOccasions = (remoteList) => {
    if (!Array.isArray(remoteList)) return;
    try { localStorage.setItem(REMOTE_STORAGE_KEY, JSON.stringify(remoteList)); } catch {}
    resolve();
  };

  resolve();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) resolve();
  });
})();
