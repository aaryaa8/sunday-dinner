// Small surprises on the dinners page. The page is complete without them.
//  - each print stamps onto the runner as it scrolls into view
//  - the radish picks a dinner at random
//  - on Sundays: "Tonight at Michelle's", and the radish gives a little shake
//  - "A year ago this week": the dinner from the same week in an earlier year
(() => {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $$ = (q) => [...document.querySelectorAll(q)];
  const dinners = $$("article.dinner:not(.skip)");

  // ---- prints stamp in --------------------------------------------------
  function stamp(img) {
    if (still) return;
    const go = () => {
      img.classList.remove("unstamped", "stamp");
      img.style.setProperty("--tilt", `${(Math.random() * 2.4 - 1.2).toFixed(2)}deg`);
      void img.offsetWidth;                      // restart the animation if it ran before
      img.classList.add("stamp");
    };
    img.complete && img.naturalWidth ? go() : img.addEventListener("load", go, { once: true });
  }
  if (!still && "IntersectionObserver" in window) {
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { seen.unobserve(e.target); stamp(e.target); }
    }, { threshold: 0.35 });
    for (const img of $$(".print")) {
      // the ones already on screen are simply there; the rest wait to be stamped
      if (img.getBoundingClientRect().top < innerHeight) continue;
      img.classList.add("unstamped");
      seen.observe(img);
    }
  }

  // ---- the radish picks a dinner ----------------------------------------
  const radish = document.querySelector(".dip");
  let last = null, timer = null;               // one timer, so a quick second tap can't cut the next one short
  radish?.addEventListener("click", () => {
    if (!dinners.length) return;
    let pick;
    do pick = dinners[Math.floor(Math.random() * dinners.length)]; while (dinners.length > 1 && pick === last);
    last = pick;
    clearTimeout(timer);
    if (!still) { radish.classList.remove("shake"); void radish.offsetWidth; radish.classList.add("shake"); }
    for (const a of $$("article.picked")) a.classList.remove("picked");
    pick.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "center" });
    const land = () => {
      pick.classList.add("picked");
      const img = pick.querySelector(".print");
      if (img) stamp(img);
      timer = setTimeout(() => pick.classList.remove("picked"), 2400);
    };
    if (still) land(); else timer = setTimeout(land, 650);
  });

  // ---- today, in San Francisco ------------------------------------------
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short",
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const days = (a, b) => (Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 864e5;
  const lines = [];

  // Sunday, unless the page already says there's no dinner tonight
  const tonight = document.querySelector(`article[data-date="${today}"]`);
  if (parts.weekday === "Sun" && !(tonight && tonight.classList.contains("skip"))) {
    const span = document.createElement("span");
    span.textContent = "Tonight at Michelle’s.";
    lines.push(span);
    if (radish && !still) radish.classList.add("sunday");
  }

  // the dinner nearest this week, one or more years back
  const WORDS = ["", "A year", "Two years", "Three years", "Four years", "Five years"];
  for (let k = 1; k < WORDS.length; k++) {
    const then = `${Number(parts.year) - k}-${parts.month}-${parts.day}`;
    const near = dinners.filter((a) => Math.abs(days(a.dataset.date, then)) <= 3);
    if (!near.length) continue;
    const hit = near.reduce((a, b) => (Math.abs(days(b.dataset.date, then)) < Math.abs(days(a.dataset.date, then)) ? b : a));
    const span = document.createElement("span");
    const link = document.createElement("a");
    link.href = "#" + hit.id;
    link.textContent = hit.dataset.label;
    span.append(`${WORDS[k]} ago this week: `, link);
    lines.push(span);
    break;
  }

  const out = document.getElementById("today");
  if (out && lines.length) {
    out.append(...lines);                       // one line each
    out.hidden = false;
  }
})();
