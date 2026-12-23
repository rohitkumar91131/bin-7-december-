(() => {
  const packs = [
    { date: "2027-01-01", folder: "happy new year icons" },
    { date: "2027-01-26", folder: "republic-day-2027-pack" },
    { date: "2027-03-23", folder: "holi-2027-pack" },
    { date: "2027-04-01", folder: "april-fools-2027-pack" },
    { date: "2027-10-29", folder: "diwali-2027-pack" },
    { date: "2027-12-25", folder: "christmas theme icons" },
  ];
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const pack = packs.find((item) => item.date === today) || null;
  window.beanSeasonalPack = pack;
  if (pack?.folder === "christmas theme icons") {
    document.documentElement.dataset.occasion = "christmas";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#091B16");
    const favicon = `/${encodeURIComponent(pack.folder)}/favicon.webp`;
    document.querySelector('link[rel="icon"]')?.setAttribute("href", favicon);
    document.addEventListener("DOMContentLoaded", () => {
      for (const icon of document.querySelectorAll('img[src="/general/favicon.png"]')) icon.src = favicon;
    }, { once: true });
  } else {
    delete document.documentElement.dataset.occasion;
  }
})();
