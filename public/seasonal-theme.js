(() => {
  const color = document.querySelector('meta[name="theme-color"]');
  const normal = color?.content;
  let timer, lastPastDate;
  function resolve() {
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());
    const year = today.slice(0, 4);
    const packs = [
      { date: "2027-01-01", folder: "happy new year icons", occasion: "new-year", color: "#0B1023" },
      { date: "2027-01-26", folder: "republic-day-2027-pack", occasion: "republic-day", color: "#0B1827" },
      { date: "2027-03-23", folder: "holi-2027-pack", occasion: "holi", color: "#170F29" },
      { date: "2027-04-01", folder: "april-fools-2027-pack", occasion: "april-fools", color: "#181127" },
      { date: `${year}-06-06`, folder: "lust", occasion: "lust", color: "#2C202A" },
      { date: `${year}-07-11`, folder: "loneliness", occasion: "loneliness", color: "#263142" },
      { date: "2027-10-29", folder: "diwali-2027-pack", occasion: "diwali", color: "#20111C" },
      { date: "2026-12-25", folder: "christmas theme icons", occasion: "christmas", color: "#091B16" },
    ];
    const todayPack = packs.find((item) => item.date === today) || null;
    const mostRecentPastPack = packs.reduce((latest, item) =>
      item.date < today && (!latest || item.date > latest.date) ? item : latest, null);
    const preferenceKey = "bean-seasonal-stay-choice";
    let savedChoice = null;
    try { savedChoice = JSON.parse(localStorage.getItem(preferenceKey) || "null"); } catch {}

    let pack = todayPack;
    if (!pack && mostRecentPastPack && savedChoice?.date === mostRecentPastPack.date &&
        savedChoice.choice === "stay" && Number(savedChoice.expiresAt) > Date.now()) {
      pack = mostRecentPastPack;
    }

    if (window.setTimeout) {
      window.clearTimeout(timer);
      const midnight = Date.parse(today + "T00:00:00+05:30") + 86400000;
      const next = pack && !todayPack ? Math.min(midnight, Number(savedChoice.expiresAt)) : midnight;
      timer = window.setTimeout(resolve, next - Date.now() + 20);
    }
    if (window.beanSeasonalPack?.date === pack?.date && window.beanSeasonalPack !== undefined &&
        lastPastDate === mostRecentPastPack?.date) return;
    lastPastDate = mostRecentPastPack?.date;
    window.beanSeasonalPack = pack;
    document.querySelector(".seasonal-stay-overlay")?.remove();
    if (pack) document.documentElement.dataset.occasion = pack.occasion;
    else delete document.documentElement.dataset.occasion;
    color?.setAttribute("content", pack?.color ?? normal);
    window.dispatchEvent?.(new Event("bean-occasion"));

    if (!pack && mostRecentPastPack &&
        !(savedChoice?.date === mostRecentPastPack.date && savedChoice.choice === "no")) {
      const ask = () => {
        if (window.beanSeasonalPack) return;
        const overlay = document.createElement("div");
        overlay.className = "seasonal-stay-overlay";
        overlay.innerHTML = `<section class="seasonal-stay-dialog" role="dialog" aria-modal="true" aria-labelledby="seasonalStayTitle" aria-describedby="seasonalStayDescription">
          <div class="seasonal-stay-mark" aria-hidden="true">🎉</div>
          <h2 id="seasonalStayTitle">Keep the ${mostRecentPastPack.occasion.replaceAll("-", " ")} icons?</h2>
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
  resolve();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) resolve();
  });
})();
