// Builds the one-page site from data/dinners.json into dist/.
// No dependencies: node scripts/build.mjs
import { readFileSync, writeFileSync, rmSync, mkdirSync, cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const { dinners } = JSON.parse(readFileSync(join(root, "data/dinners.json"), "utf8"));

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

// typographic apostrophes and quotes, then HTML-escape
const typo = (s) => String(s).replace(/(\w)'(\w)/g, "$1’$2").replace(/'/g, "’").replace(/"([^"]*)"/g, "“$1”");
const esc = (s) => typo(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const parts = (iso) => { const [y, m, d] = iso.split("-").map(Number); return { y, m, d }; };
// "6 December 2026", kept on one line
const day = (iso) => { const { y, m, d } = parts(iso); return `${d}\u00a0${MONTHS[m - 1]}\u00a0${y}`; };

// number the dinners that happened, oldest first
const sorted = [...dinners].sort((a, b) => a.date.localeCompare(b.date));
let n = 0;
for (const e of sorted) if (!e.skipped) e.num = ++n;

function tally(e) {
  const bits = [];
  if (e.people) bits.push(`${e.people} ${e.people === 1 ? "person" : "people"}`);
  if (e.bottles) bits.push(`${e.bottles} ${e.bottles === 1 ? "bottle" : "bottles"} of wine`);
  return bits.length ? `<p class="tally">${bits.join(", ")}</p>` : "";
}

function altText(e) {
  const dish = e.print?.dish || e.menu?.[0] || "the dinner";
  return `Block print of ${dish.replace(/!$/, "").toLowerCase()}`;
}

// wine stains on the runner (public/stains.js): every dinner whose note mentions a spill, and about
// a third of the rest, picked from the date so the same dinners keep their stains on every visit
const SPILL = /\b(spill(?:ed|s|ing)?|spilt)\b|\bknock(?:ed)? over\b|\bwine stain/i;
const fnv = (s) => { let x = 2166136261; for (const c of s) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619) >>> 0; } return x; };
const spilled = (e) => !e.skipped && (SPILL.test(e.note || "") || fnv("red" + e.date) % 3 === 0);

let eager = 3;
function dinner(e) {
  const id = `dinner-${e.num}`;
  const note = e.note ? `<p class="note">${esc(e.note)}</p>` : "";
  const menu = e.menu?.length ? `<ul class="menu">${e.menu.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : "";
  const print = e.print
    ? `<img class="print" src="${esc(e.print.file)}" alt="${esc(altText(e))}" width="${e.print.w || 720}" height="${e.print.h || 720}"${eager-- > 0 ? "" : ' loading="lazy"'} decoding="async">`
    : "";
  const label = e.print?.dish || e.menu?.[0] || e.note || "dinner";
  return `<article class="dinner" id="${id}" data-date="${e.date}" data-label="${esc(label.replace(/!$/, ""))}"${spilled(e) ? ' data-wine="spilled"' : ""}>
  <h2><a href="#${id}">${day(e.date)}</a></h2>
  ${print}${menu}${tally(e)}${note}
  <p class="no">Dinner ${e.num}</p>
</article>`;
}

// a Sunday without a dinner: the same date heading and note as a dinner, "No dinner" where the menu goes
function skipped(e) {
  const note = e.note ? `<p class="note">${esc(e.note)}</p>` : "";
  return `<article class="dinner skip" id="sunday-${e.date}" data-date="${e.date}">
  <h2><a href="#sunday-${e.date}">${day(e.date)}</a></h2>
  <p class="menu nd">No dinner</p>${note}
</article>`;
}

const body = [...sorted].reverse().map((e) => (e.skipped ? skipped(e) : dinner(e))).join("\n");

const anySpill = dinners.some(spilled);
const intro = "Michelle’s Sunday family dinners";
const desc = `Every dinner at Michelle’s in San Francisco: the date, what was cooked and brought, and a block print of the dish.`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sunday Dinner</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="Sunday Dinner">
<meta property="og:description" content="${esc(desc)}">
<meta name="theme-color" content="#C0B1A0">
<link rel="icon" href="favicon.png" type="image/png">
<link rel="preload" href="fonts/alegreya.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css">
${anySpill ? '<link rel="stylesheet" href="stains.css">\n' : ""}</head>
<body>
<main class="runner">
<header>
  <button class="mark dip" type="button" title="Pick a dinner at random" aria-label="Show a dinner at random"><img src="radish.webp" alt="" width="54" height="84"></button>
  <h1>Sunday Dinner</h1>
  <p class="intro">${intro}</p>
  <p class="today" id="today" hidden></p>
  <p class="log"><a class="back" href="add/">Log a dinner</a></p>
</header>
${body}
<footer>
  <p class="add-link"><a class="back" href="add/">Log a dinner</a></p>
  <p>i’ll miss sunday dinners! - aaryaa</p>
</footer>
</main>
<script src="surprises.js" defer></script>${anySpill ? '\n<script src="stains.js" defer></script>' : ""}
</body>
</html>
`;

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, "public"), dist, { recursive: true });
writeFileSync(join(dist, "index.html"), html);
// the form reads this to fill in a dinner that's already on the page
writeFileSync(join(dist, "dinners.json"), JSON.stringify({ dinners: sorted.map(({ num, ...e }) => e) }));
writeFileSync(join(dist, "404.html"), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Not here · Sunday Dinner</title><link rel="icon" href="/favicon.png" type="image/png"><link rel="stylesheet" href="/site.css"></head>
<body><main class="runner"><header><h1>Not on the table</h1>
<p class="intro">There’s no page at this address. <a class="back" href="/">All the dinners are on the front page.</a></p></header></main></body></html>
`);
console.log(`built dist/ with ${n} dinners and ${sorted.length - n} skipped Sundays`);
