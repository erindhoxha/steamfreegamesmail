// Builds the parts of the website that come from data/history.json:
//   docs/free-games.html             the latest free Steam games, with links to each year and search
//   docs/free-steam-games-<year>.html   one page per year, by month. Giveaways from before our own checks
//                                    began are in data/past.json (see import-past.js)
//   docs/game/<slug>.html            a page for each game that was free more than once (game-pages.js)
//   docs/games-index.json            names, dates and links of every game, loaded when someone searches
//   docs/index.html        the "Free on Steam right now" section (also on docs/welcome.html), between the
//                          <!-- free-now:start --> and <!-- free-now:end --> markers
// Runs after every check (check-free-games.js), and only writes a file when its content
// changed, so the workflow commits only when something on the site is different.
// Uses the site's Tailwind classes (steam-*), so run `npm run site:css` after changing them.
// Usage: node server/site.js
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { readHistory, dayOf } = require("./history");
const { readExtras, shownExtras } = require("./extras");
const { buildWelcomeHtml, buildWelcomeText } = require("./email");
const gamePages = require("./game-pages");
const i18n = require("./i18n");
const pageI18n = require("./page-i18n");

const DOCS = path.join(__dirname, "..", "docs");
const SITE = "https://steamfreegamesmail.com";
// From before our own checks: free-to-keep games (import-past.js) and free weekends (import-weekends.js).
const PAST_FILES = ["past.json", "past-weekends.json"].map((f) => path.join(__dirname, "..", "data", f));
const DAY_MS = 24 * 60 * 60 * 1000;

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const SHORT = MONTHS.map((m) => m.slice(0, 3));

// The stylesheet's address changes when it does, so browsers don't show new pages with an old copy.
const cssVersion = () => crypto.createHash("md5").update(fs.readFileSync(path.join(DOCS, "styles", "output.css"))).digest("hex").slice(0, 8);

const yearPath = (year) => `/free-steam-games-${year}`;
const LATEST_MONTHS = 3; // months shown on /free-games
const MIN_INDEXED = 3; // a year with fewer games has a page, but search engines are told to skip it

const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

const LABEL = { keep: "Free to keep", weekend: "Free weekend", demo: "Free demo" };

// "Dec 9" from "2026-12-09"
const short = (day) => `${SHORT[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;

// "Dec 9, 2026" or "Dec 4 – Dec 7, 2026"
function seen(g) {
  const from = g.firstSeen.slice(0, 4);
  const year = g.lastSeen.slice(0, 4);
  if (g.firstSeen === g.lastSeen) return `${short(g.firstSeen)}, ${year}`;
  return `${short(g.firstSeen)}${from === year ? "" : `, ${from}`} – ${short(g.lastSeen)}, ${year}`;
}

// "Dec 10, 6 PM UTC"
function ends(ms) {
  const d = new Date(ms);
  const h = d.getUTCHours();
  return `${SHORT[d.getUTCMonth()]} ${d.getUTCDate()}, ${h % 12 || 12} ${h < 12 ? "AM" : "PM"} UTC`;
}

// The same, as HTML: docs/times.js changes it to the visitor's own time zone.
const localTime = (ms) => `<time datetime="${new Date(ms).toISOString()}" data-local>${ends(ms)}</time>`;

// Free now: seen by today's or yesterday's check (the checker runs every 30 minutes, so a game
// that stopped being free stops being seen), and its end time, if known, hasn't passed.
const isLive = (g, now) => g.lastSeen >= dayOf(now - DAY_MS) && (!g.endsAt || g.endsAt > now);

const thumb = (g, size) => {
  const letter = esc((g.title.match(/[A-Za-z0-9]/) || ["?"])[0].toUpperCase());
  const img = g.image
    ? `<img src="${esc(g.image)}" alt="${esc(g.title)}" aria-hidden="true" loading="lazy" class="absolute inset-0 h-full w-full object-cover" onerror="this.remove()" />`
    : "";
  return `<span class="relative flex ${size} shrink-0 items-center justify-center overflow-hidden rounded-md bg-steam-panel font-bold text-steam-muted" aria-hidden="true">${letter}${img}</span>`;
};

// ---- Home page section -----------------------------------------------------------------

const BUTTON =
  "mt-4 inline-flex items-center gap-2 rounded-md border border-steam-panel bg-steam-header/60 px-4 py-2 font-semibold text-steam-ink hover:border-steam-link hover:bg-steam-panel/60";

// Words for the pages in other languages (i18n.js); English is the same words as before.
const T = (lang) => i18n.LANGS[lang];
const localTimeIn = (ms, lang) => (lang === "en" ? localTime(ms) : `<time datetime="${new Date(ms).toISOString()}" data-local>${i18n.endsIn(lang, ms)}</time>`);
const dayIn = (ms, lang) => (lang === "en" ? ends(ms).split(",")[0] : i18n.dayIn(lang, ms));
const seenLang = (g, lang) => (lang === "en" ? seen(g) : i18n.seenIn(lang, g));
const arrowFor = (lang) => (T(lang).dir === "rtl" ? "&larr;" : "&rarr;");

// In the corner of the game's card. What it sends; docs/share.js opens the share menu.
function shareButton(g, lang = "en") {
  const text = T(lang).share(g.title, g.kind === "keep", g.endsAt ? dayIn(g.endsAt, lang) : "");
  return `<button type="button" data-share="${esc(text)}" data-url="${SITE}${T(lang).prefix}/?utm_source=share" aria-label="Share ${esc(g.title)}" hidden class="text-steam-ink"></button>`;
}

function homeRow(g, lang = "en") {
  const t = T(lang);
  const label = g.kind === "keep" ? t.claim : t.play;
  const detail = g.endsAt ? t.untilLong(localTimeIn(g.endsAt, lang)) : esc(t.limited);
  return `
          <div class="relative mt-4 w-full md:max-w-md">
          <a href="${esc(g.url)}" target="_blank" rel="noopener" class="group flex w-full items-center gap-4 rounded-lg border border-steam-panel bg-steam-header/60 p-3 hover:border-steam-link">
            ${thumb(g, "h-[52px] w-[112px]")}
            <span class="min-w-0 flex-1">
              <span class="block truncate font-bold text-steam-ink" style="padding-right: 28px">${esc(g.title)}</span>
              <span class="block text-sm text-steam-muted">${detail}</span>
              <span class="flex text-sm"><span>${g.kind === "keep" && g.price ? `<span class="text-steam-muted line-through">${esc(i18n.priceIn(lang, g.price))}</span>&nbsp; ` : ""}<strong class="text-steam-ink">${esc(t.label[g.kind] || t.free)}</strong></span><span class="hidden shrink-0 font-semibold text-steam-link group-hover:underline sm:inline" style="margin-left: auto">${esc(label)} ${arrowFor(lang)}</span></span>
            </span>
          </a>
          ${shareButton(g, lang)}
          </div>`;
}

// Where a free game would be, when there's none.
const emptyCard = (lang = "en") => `
          <div class="mt-4 w-full rounded-lg border border-dashed border-steam-muted/30 px-5 py-6 text-center md:max-w-md">
            <svg width="26" height="26" class="mx-auto text-steam-link" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"><path d="M3.5 8.5h17v4h-17zM5 12.5h14v8H5zM12 8.5v12M12 8.5C9 8.5 7 7.3 7 5.6 7 4.500 7.900 3.500 9 3.500c1.800 0 3 2.200 3 5 0-2.800 1.200-5 3-5 1.100 0 2 1 2 2.100 0 1.700-2 2.900-5 2.900z" /></svg>
            <p class="mt-2 font-bold text-steam-ink">${esc(T(lang).nothing)}</p>
            <p class="mx-auto mt-0.5 max-w-[360px] text-sm text-steam-muted">${esc(T(lang).nothingText)}</p>
          </div>`;

// The latest games that are over, so the home page shows something even when nothing is free. This
// month's, topped up with earlier ones to at least 4; games to keep come before free weekends.
function latestGames(games, now, lang = "en") {
  const t = T(lang);
  const over = games.filter((g) => g.kind !== "demo" && !isLive(g, now));
  const month = over.filter((g) => monthOf(g) === dayOf(now).slice(0, 7));
  const picked = (month.length >= 4 ? month.sort((a, b) => (a.kind === "keep" ? 0 : 1) - (b.kind === "keep" ? 0 : 1)) : over).slice(0, month.length >= 4 ? 5 : 4);
  if (!picked.length) return "";
  // "Dec 4 – 7" without the year, in English; the other languages keep theirs.
  const when = (g) => (lang === "en" ? seen(g).replace(/, \d{4}$/, "").replace(/^(\w+) (\d+) – \1 /, "$1 $2 – ") : seenLang(g, lang));
  return `
          <div class="mt-6 w-full md:max-w-md">
            <h3 class="font-bold text-steam-ink">${esc(t.latestTitle)}</h3>
            <p class="text-sm text-steam-muted">${esc(t.latestText)}</p>
            <ul class="mt-3 divide-y divide-white/5 overflow-hidden rounded-xl border border-steam-panel bg-[#1d2c3d]">${picked
              .map((g) => `
              <li><a href="${esc(g.url)}" target="_blank" rel="noopener" class="group flex items-center gap-4 px-3 py-2.5 transition-colors hover:bg-[#233649]">
                ${thumb(g, "h-[45px] w-[96px]")}
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-semibold text-steam-ink transition-colors group-hover:text-steam-link">${esc(g.title)}</span>
                  <span class="block truncate text-sm text-steam-muted">${esc(t.label[g.kind])} · ${esc(when(g))}</span>
                </span>
              </a></li>`)
              .join("")}
            </ul>
          </div>`;
}

// One free add-on (extras.js): its name without the game's, the game it needs, and what it costs otherwise.
function extraRow(e, lang = "en") {
  const t = T(lang);
  const rest = e.game && e.title.toLowerCase().startsWith(e.game.toLowerCase()) ? e.title.slice(e.game.length).replace(/^\s*[-–—:]+\s*/, "").trim() : "";
  const price = e.price ? `<span class="text-steam-muted line-through">${esc(i18n.priceIn(lang, e.price))}</span>&nbsp; ` : "";
  const until = e.endsAt ? `<span class="block text-steam-muted">${t.until(`<time datetime="${new Date(e.endsAt).toISOString()}" data-local="day">${dayIn(e.endsAt, lang)}</time>`)}</span>` : "";
  return `
              <li><a href="${esc(e.url)}" target="_blank" rel="noopener" class="group flex items-center gap-4 px-3 py-2.5 transition-colors hover:bg-[#233649]">
                ${thumb(e, "h-[45px] w-[96px]")}
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-semibold text-steam-ink transition-colors group-hover:text-steam-link">${esc(rest || e.title)}</span>
                  <span class="block text-sm text-steam-muted">${e.game ? esc(t.needs(e.game)) : esc(t.addon)}</span>
                </span>
                <span class="shrink-0 whitespace-nowrap text-sm" style="text-align: right">${price}<strong class="text-steam-ink">${esc(t.free)}</strong>${until}</span>
              </a></li>`;
}

const HOME_EXTRAS = 3;

// No section when there are none. The rest are on the list page.
function homeExtras(extras, lang = "en") {
  if (!extras.length) return "";
  const t = T(lang);
  const more = extras.length - HOME_EXTRAS;
  return `
          <div class="mt-6 w-full md:max-w-md">
            <h3 class="font-bold text-steam-ink">${esc(t.extrasShort)}</h3>
            <p class="text-sm text-steam-muted">${esc(t.extrasNote)}</p>
            <ul class="mt-3 divide-y divide-white/5 overflow-hidden rounded-xl border border-steam-panel bg-[#1d2c3d]">${extras.slice(0, HOME_EXTRAS).map((e) => extraRow(e, lang)).join("")}
            </ul>${more > 0 ? `
            <a href="${t.prefix}/free-games#extras" class="mt-2 inline-block text-sm text-steam-link underline">${esc(t.moreExtras(more))} ${arrowFor(lang)}</a>` : ""}
          </div>`;
}

// On the list page: one closed row, so it doesn't push the games down. The link above opens it.
function listExtras(extras, lang = "en") {
  if (!extras.length) return "";
  const t = T(lang);
  return `
      <details id="extras" class="month mt-4 overflow-hidden rounded-xl border border-steam-panel bg-[#1d2c3d]" style="scroll-margin-top: 84px">
        <summary class="flex items-baseline gap-3 bg-[#223548]/40 px-4 py-3 text-[15px] font-bold text-steam-ink"><span>${esc(t.extrasTitle)}</span><span class="count">${extras.length}</span></summary>
        <p class="px-4 py-2.5 text-sm text-steam-muted">${esc(t.extrasNote)}</p>
        <ul>${extras.map((e) => extraRow(e, lang)).join("")}
        </ul>
      </details>
      <script>if (location.hash === "#extras") document.getElementById("extras").open = true;</script>${TIMES_SCRIPT}`;
}

const SHARE_SCRIPT = `
          <script src="/share.js" defer></script>`;
const TIMES_SCRIPT = `
          <script src="/times.js" defer></script>`;

// games: every game, for the latest ones. withRepeats: the home page also links to the games free most often.
function renderHome(history, now, games, extras = [], withRepeats = false, lang = "en") {
  const t = T(lang);
  const live = history
    .filter((g) => isLive(g, now))
    .sort(
      (a, b) => (a.kind === "keep" ? 0 : 1) - (b.kind === "keep" ? 0 : 1) || b.firstSeen.localeCompare(a.firstSeen),
    );
  const body = live.length
    ? live.map((g) => homeRow(g, lang)).join("")
    : emptyCard(lang);
  return `<!-- free-now:start (generated by server/site.js, don't edit by hand) -->
        <div>
          <h2 class="text-xl font-bold text-steam-ink">${esc(t.nowTitle)}</h2>
          <p class="mt-1 text-sm text-steam-muted">${esc(t.checked)}</p>${body}${live.length ? SHARE_SCRIPT : ""}${TIMES_SCRIPT}${homeExtras(extras, lang)}${latestGames(games, now, lang)}${withRepeats ? gamePages.repeatLinks(games, lang) : ""}
          <a href="${t.prefix}/free-games" class="${BUTTON}">${esc(t.everyGame)} <span aria-hidden="true">${arrowFor(lang)}</span></a>
        </div>
        <!-- free-now:end -->`;
}

// ---- List page --------------------------------------------------------------------------

// Within a month, the games to keep come first, then the free weekends, each under its own heading.
const KIND_HEADING = { keep: "Free to keep", weekend: "Free weekends", demo: "Free demos" };
const byKind = (list) => Object.keys(KIND_HEADING).map((kind) => [kind, list.filter((g) => g.kind === kind)]).filter(([, games]) => games.length);

// A past offer of a game with its own page links there; one that's free now links to Steam.
function listRow(g, now, pages, lang = "en") {
  const t = T(lang);
  const live = isLive(g, now);
  const page = !live && pages?.get(g.appId);
  const link = page ? `href="${t.prefix}${page.path}"` : `href="${esc(g.url)}" target="_blank" rel="noopener"`;
  return `
            <li data-name="${esc(g.title.toLowerCase())}">
              <a class="flex items-center gap-4 px-4 py-2.5" ${link}>
                ${thumb(g, "h-[45px] w-[96px]")}
                <span class="min-w-0 flex-1">
                  <span class="name block font-semibold text-steam-ink">${t.dir === "rtl" ? `<bdi>${esc(g.title)}</bdi>` : esc(g.title)}${live ? ` <span class="ml-1 whitespace-nowrap rounded border border-steam-link px-1.5 text-xs font-semibold text-steam-link">${esc(t.freeNow)}</span>` : ""}</span>
                  <span class="block text-sm text-steam-muted">${esc(seenLang(g, lang))}${g.kind === "keep" && g.price ? ` · ${esc(t.normally(i18n.priceIn(lang, g.price)))}` : ""}</span>
                </span>
                <span class="go text-steam-muted" aria-hidden="true">&rarr;</span>
              </a>
            </li>`;
}

// Structured data for the list page: a collection page within the site, and a breadcrumb trail
// (Home > Free games) that Google can show in search results. "<" is escaped so a game name can't
// close the script tag.
function structuredData(url, name, description, year, lang = "en") {
  const t = T(lang);
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": url,
        url,
        name,
        description,
        inLanguage: t.hreflang,
        isPartOf: { "@id": `${SITE}/#website` },
        breadcrumb: { "@id": `${url}#breadcrumb` },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: t.homeCrumb, item: `${SITE}${t.prefix}/` },
          { "@type": "ListItem", position: 2, name: t.freeGames, item: `${SITE}${t.prefix}/free-games` },
          ...(year ? [{ "@type": "ListItem", position: 3, name: year, item: url }] : []),
        ],
      },
    ],
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

// Every game, newest first: our own finds and the older archive.
const allGames = (history, past) =>
  [...history, ...past].sort((a, b) => b.firstSeen.localeCompare(a.firstSeen) || a.title.localeCompare(b.title));

const yearOf = (g) => g.firstSeen.slice(0, 4);
const monthOf = (g) => g.firstSeen.slice(0, 7);
const yearsOf = (games) => [...new Set(games.map(yearOf))];

const TAB_YEARS = 4; // years with their own tab; the older ones are in a menu

// One year's page, or without a year the main page with the latest months.
function renderList(games, now, year, extras = [], lang = "en") {
  const t = T(lang);
  const years = yearsOf(games);
  const pages = gamePages.gamePages(games);
  const latest = [...new Set(games.map(monthOf))].slice(0, LATEST_MONTHS);
  const shown = games.filter((g) => (year ? yearOf(g) === year : latest.includes(monthOf(g))));
  const months = new Map();
  for (const g of shown) {
    if (!months.has(monthOf(g))) months.set(monthOf(g), []);
    months.get(monthOf(g)).push(g);
  }
  // Free now first within each month; the rest keep their order (newest first).
  for (const list of months.values()) list.sort((a, b) => isLive(b, now) - isLive(a, now));
  const firstYear = years[years.length - 1] || "";
  const updated = i18n.longDate(lang, now);

  const sections = [...months.entries()]
    .map(
      ([key, list]) => `
        <details class="month mt-4 overflow-hidden rounded-xl border border-steam-panel bg-[#1d2c3d]" open>
          <summary class="flex items-baseline gap-3 bg-[#223548]/40 px-4 py-3 text-[15px] font-bold text-steam-ink">
            <span>${lang === "en" ? `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}` : esc(i18n.monthName(lang, key))}</span>
            <span class="count">${esc(t.games(list.length))}</span>
          </summary>
${byKind(list)
            .map(([kind, games]) => `          <h3 class="flex justify-between gap-3 border-t border-steam-panel bg-steam-header/20 px-4 py-1.5 text-sm font-semibold text-steam-text"><span>${esc(t.heading[kind])}</span><span class="count">${games.length}</span></h3>
          <ul>${games.map((g) => listRow(g, now, pages, lang)).join("")}
          </ul>`)
            .join("\n")}
        </details>`,
    )
    .join("");

  // Tabs for the newest years and a menu for the rest, the same as on the Epic site.
  const yearLink = (href, label, current) => `<a href="${t.prefix}${href}"${current ? ' aria-current="page"' : ""}>${label}</a>`;
  const older = years.slice(TAB_YEARS);
  const yearLinks = [
    yearLink("/free-games", esc(t.latest), !year),
    ...years.slice(0, TAB_YEARS).map((y) => yearLink(yearPath(y), y, y === year)),
    older.length
      ? `<details><summary${older.includes(year) ? ' class="current"' : ""}>${older.includes(year) ? year : esc(t.older)}</summary><div>${older.map((y) => yearLink(yearPath(y), y, y === year)).join("")}</div></details>`
      : "",
  ].join("\n        ");

  const soFar = year === years[0] ? " so far" : "";
  const count = t.games(shown.length);
  const path = year ? yearPath(year) : "/free-games";
  const url = `${SITE}${t.prefix}${path}`;
  const title = year ? t.titleYear(year) : t.titleAll;
  const description = year ? t.descYear(year, count, !!soFar) : t.descAll(firstYear, games.length);
  const h1 = year ? t.h1Year(year) : t.h1All;

  return `<!DOCTYPE html>
<!-- Generated by server/site.js from data/history.json and data/past.json. Edit those, not this file. -->
<html lang="${t.hreflang}"${t.dir === "rtl" ? ' dir="rtl"' : ""}>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <link rel="canonical" href="${url}" />
    ${i18n.alternates(SITE, path)}
    <meta name="robots" content="${year && shown.length < MIN_INDEXED ? "noindex" : "index"}, follow" />
    <meta name="theme-color" content="#171a21" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png" />
    <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
    <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />
    <link rel="manifest" href="/site.webmanifest" />
    <link href="/styles/output.css?v=${cssVersion()}" rel="stylesheet" />
    <link href="/styles/lang-menu.css" rel="stylesheet" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Steam Free Games Mail" />
    <meta property="og:locale" content="${t.og}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:image" content="${SITE}/img/og-image.jpg?v=5" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="Steam Free Games Mail: email alerts for free Steam games" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${esc(title)}" />
    <meta name="twitter:description" content="${esc(description)}" />
    <meta name="twitter:image" content="${SITE}/img/og-image.jpg?v=5" />
    <meta name="twitter:image:alt" content="Steam Free Games Mail: email alerts for free Steam games" />
    <style>
      /* Years: one row of tabs, with the older ones in a menu. */
      .years { display: flex; margin-top: 24px; border-bottom: 1px solid #2a475e; font-size: 15px; font-weight: 600; }
      .years a, .years summary { color: #8f98a0; text-decoration: none; white-space: nowrap; cursor: pointer; transition: color 0.15s, background-color 0.15s; }
      .years > a, .years summary { margin-bottom: -1px; padding: 10px 14px; border-bottom: 2px solid transparent; }
      .years > a:first-child { padding-left: 2px; }
      .years a:hover, .years summary:hover, .years [open] summary { color: #e4edf5; }
      .years > a[aria-current], .years summary.current { border-color: #66c0f4; color: #e4edf5; }
      .years details { position: relative; margin-left: auto; }
      .years summary { display: flex; align-items: center; gap: 8px; padding-right: 4px; list-style: none; }
      .years summary::-webkit-details-marker { display: none; }
      .years summary::after { content: ""; width: 6px; height: 6px; border: solid currentColor; border-width: 0 2px 2px 0; transform: translateY(-2px) rotate(45deg); }
      .years details > div { position: absolute; z-index: 20; top: calc(100% + 8px); right: 0; display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; width: 232px; padding: 8px; border: 1px solid #2a475e; border-radius: 10px; background: #1d2c3d; box-shadow: 0 8px 20px rgba(0, 0, 0, 0.35); }
      .years details a { padding: 8px 0; border-radius: 6px; text-align: center; }
      .years details a:hover, .years details a[aria-current] { background: #2a4158; color: #e4edf5; }
      .years a:focus-visible, .years summary:focus-visible { outline: 2px solid #66c0f4; outline-offset: -2px; border-radius: 4px; }
      @media (max-width: 480px) { .years > a, .years summary { padding-left: 9px; padding-right: 9px; } .years > a:first-child { padding-left: 2px; } .years summary { padding-right: 4px; } }
      @media (max-width: 360px) { .years { font-size: 14px; } .years > a, .years summary { padding-left: 5px; padding-right: 5px; } }
      /* How many games: a pill. */
      .count { flex: none; align-self: center; min-width: 24px; padding: 2px 9px; border-radius: 99px; background: rgba(102, 192, 244, 0.13); color: #c3ced8; font-size: 12px; font-weight: 600; line-height: 18px; text-align: center; }
      /* Each month is one panel. Its arrow turns and its games slide open (browsers without
         ::details-content just open it). */
      .month { interpolate-size: allow-keywords; }
      .month summary { list-style: none; cursor: pointer; transition: background-color 0.15s; }
      .month summary::-webkit-details-marker { display: none; }
      .month summary:hover { background: #2a4158; }
      .month summary > span:first-child { flex: 1; }
      .month summary::after { content: ""; flex: none; align-self: center; width: 8px; height: 8px; margin: 0 4px 0 6px; border: solid #8f98a0; border-width: 0 2px 2px 0; transform: translateY(-2px) rotate(45deg); transition: transform 0.2s, border-color 0.15s; }
      .month[open] summary::after { transform: translateY(2px) rotate(-135deg); }
      .month summary:hover::after { border-color: #66c0f4; }
      .month::details-content { block-size: 0; overflow: clip; transition: block-size 0.25s ease, content-visibility 0.25s allow-discrete; }
      .month[open]::details-content { block-size: auto; }
      .month li + li { border-top: 1px solid rgba(255, 255, 255, 0.06); }
      .month summary:focus-visible, .month a:focus-visible { outline: 2px solid #66c0f4; outline-offset: -2px; }
      .month a, .month .name, .month .go { transition: background-color 0.15s, color 0.15s, transform 0.15s; }
      .month a:hover { background: #233649; }
      .month a:hover .name, .month a:hover .go { color: #66c0f4; }
      .month a:hover .go { transform: translateX(3px); }
      @media (prefers-reduced-motion: reduce) { .month *, .month::details-content, .month summary::after { transition: none; } }
      /* Arabic is written right to left: mirror what points or sits on one side. */
      [dir="rtl"] .go { transform: scaleX(-1); }
      [dir="rtl"] .month a:hover .go { transform: scaleX(-1) translateX(3px); }
      [dir="rtl"] .years > a:first-child { padding-left: 14px; padding-right: 2px; }
      [dir="rtl"] .years details { margin-left: 0; margin-right: auto; }
      [dir="rtl"] .years details > div { right: auto; left: 0; }
      [dir="rtl"] .month summary::after { margin: 0 6px 0 4px; }
    </style>
    ${structuredData(url, title, description, year, lang)}
  </head>
  <body class="bg-steam-bg text-steam-text overflow-x-hidden">
    <nav class="border-b border-steam-panel/60 bg-steam-header/40 text-[15px] font-semibold max-[360px]:text-sm" aria-label="Main">
      <div class="mx-auto flex h-16 max-w-screen-sm items-center justify-between gap-3 px-4 max-[360px]:gap-2 max-[360px]:px-3">
        <a href="${t.prefix}/" class="flex items-center gap-2 whitespace-nowrap rounded-md font-bold text-steam-ink outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link"><svg viewBox="0 0 512 512" width="24" height="24" class="h-6 w-6 flex-none" aria-hidden="true" focusable="false"><rect width="512" height="512" fill="#1B2838"/><path fill="none" stroke="#F1F4F8" stroke-width="64" d="M370 144H234a56 56 0 0 0 0 112h48a56 56 0 0 1 0 112H146"/></svg><span class="max-[560px]:sr-only">Steam Free Games Mail</span></a>
        <div class="flex items-center gap-1 max-[360px]:gap-0">
          <a href="${t.prefix}/free-games"${year ? "" : ' aria-current="page"'} class="rounded-md px-2.5 py-1.5 whitespace-nowrap outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link max-[560px]:px-2 max-[360px]:px-1.5 bg-steam-panel text-steam-ink">${esc(t.navAll)}</a>
          <a href="${t.prefix}/advertise" class="site-nav-advertise rounded-md px-2.5 py-1.5 whitespace-nowrap outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link max-[560px]:px-2 max-[360px]:px-1.5 hover:bg-steam-panel hover:text-steam-ink">${esc(t.navAdvertise)}</a>
          <a href="${t.prefix}/#subscribe" class="rounded-md px-2.5 py-1.5 whitespace-nowrap outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link max-[560px]:px-2 max-[360px]:px-1.5 ml-1 bg-steam-buy text-white hover:bg-[#4c690d]">${esc(t.navSubscribe)}</a>
          ${i18n.switcher(path, lang)}
        </div>
      </div>
    </nav>
    <main id="main" class="mx-auto w-full max-w-screen-sm px-4 pb-16 pt-8">
      <h1 class="text-3xl font-bold text-steam-ink">${h1}</h1>
      <p class="mt-3">
        ${esc(t.intro)}
        ${esc(year ? t.introYear(count, year, !!soFar) : t.introAll(games.length, firstYear))}
      </p>
${
        year && year < "2026"
          ? ""
          : `      <p class="mt-2">
        ${esc(t.since)}
      </p>
`
      }      <p class="mt-2 text-sm text-steam-muted" data-updated>${esc(t.updated(updated))}</p>
      <nav class="years" aria-label="${esc(t.byYear)}">
        ${yearLinks}
      </nav>

      <div class="sticky top-0 z-10 -mx-4 mb-2 mt-3 border-b border-steam-panel bg-steam-bg px-4 py-3">
        <input id="q" type="search" placeholder="${esc(t.search(games.length))}" aria-label="${esc(t.searchLabel)}"
          class="h-10 w-full rounded-lg border border-steam-panel bg-steam-header/60 px-3 text-steam-ink placeholder:text-steam-muted focus:border-steam-link focus:outline-none" />
      </div>
      <p id="empty" class="text-steam-muted" role="status" hidden></p>
      <ul id="results" hidden></ul>
      <div id="list">${year ? "" : listExtras(extras, lang)}${sections}
      </div>

      <div class="mt-10 rounded-lg border border-steam-panel p-5">
        <p class="font-bold text-steam-ink">${esc(t.signupTitle)}</p>
        <p class="mt-1">${esc(t.signupText)}</p>
        <a href="${t.prefix}/#subscribe" class="mt-2 inline-block text-steam-link underline">${esc(t.signupLink)} ${arrowFor(lang)}</a>
      </div>
      <p class="mt-8 text-sm text-steam-muted">${esc(t.footerLead)} <a class="text-steam-link underline" href="https://freegamesmail.com${t.prefix}/free-games">${esc(t.footerLink)}</a>.</p>
      <p class="mt-2 text-sm text-steam-muted">${esc(t.credits)}</p>
      <p class="mt-2 text-sm text-steam-muted">${i18n.otherSites("https://steamfreegamesmail.com", lang, ' class="text-steam-link underline"')}</p>
    </main>
    <script>
      // The menu of older years closes on a click elsewhere or Escape.
      var older = document.querySelector(".years details");
      if (older) {
        document.addEventListener("pointerdown", function (e) { if (!older.contains(e.target)) older.open = false; }); // not "click": iPhones send none for a tap on the page itself
        document.addEventListener("keydown", function (e) { if (e.key === "Escape") older.open = false; });
      }
      // Search covers every year. The list of names is fetched once, on the first search.
      var q = document.getElementById("q");
      var empty = document.getElementById("empty");
      var results = document.getElementById("results");
      var list = document.getElementById("list");
      var index;
      function load() {
        if (!index) index = fetch("/games-index.json").then(function (r) {
          if (!r.ok) throw new Error(r.status);
          return r.json();
        }).catch(function (e) { index = null; throw e; });
        return index;
      }
      function row(g) {
        var li = document.createElement("li");
        var a = document.createElement("a");
        a.href = g.url;
        a.target = "_blank";
        a.rel = "noopener";
        a.className = "block rounded-lg p-2 hover:bg-steam-panel/50";
        [[g.title, "block font-semibold text-steam-ink"], [g.info, "block text-sm text-steam-muted"]].forEach(function (x) {
          var span = document.createElement("span");
          span.className = x[1];
          span.textContent = x[0];
          a.appendChild(span);
        });
        li.appendChild(a);
        return li;
      }
      function say(text) {
        empty.textContent = text;
        empty.hidden = !text;
      }
      function search() {
        var term = q.value.trim().toLowerCase();
        list.hidden = !!term;
        results.hidden = !term;
        if (!term) return say("");
        load().then(function (games) {
          if (q.value.trim().toLowerCase() !== term) return;
          var found = games.filter(function (g) { return g.title.toLowerCase().indexOf(term) !== -1; });
          results.textContent = "";
          found.forEach(function (g) { results.appendChild(row(g)); });
          say(found.length ? "" : ${JSON.stringify(t.noMatch)});
        }).catch(function () {
          results.textContent = "";
          say(${JSON.stringify(t.searchBroken)});
        });
      }
      q.addEventListener("focus", function () { load().catch(function () {}); });
      q.addEventListener("input", search);
    </script>
  </body>
</html>
`;
}

// Writes the file only if it changed. The list pages show "Updated <date>" (in their language),
// which would change every day on its own, so that line is ignored when comparing.
// Pages get a title short enough for search results (page-i18n.js fitTitle).
function writeIfChanged(file, content) {
  if (file.endsWith(".html")) content = pageI18n.fitTitle(content);
  const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const strip = (s) => s.replace(/<p [^>]*data-updated>[^<]*<\/p>|Updated [A-Z][a-z]+ \d+, \d{4}/, "");
  if (strip(old) === strip(content)) return false;
  fs.writeFileSync(file, content);
  return true;
}

// What's free right now, from the list the checker keeps. Games to keep first, and only a few:
// there can be a dozen free weekends at once.
const MAX_GAMES = 4;
function liveGames(now = Date.now()) {
  const live = readHistory().filter((g) => isLive(g, now));
  return [...live.filter((g) => g.kind === "keep"), ...live.filter((g) => g.kind !== "keep")].slice(0, MAX_GAMES).map((g) => {
    const what = g.kind === "keep" ? "Free to keep" : "Free to play";
    return { ...g, note: g.endsAt ? `${what} until ${ends(g.endsAt)}` : `${what} for a limited time` };
  });
}

// The welcome email, ready to send except for the unsubscribe link. The signup service
// (worker/index.js in the freegamesmail repo) fetches it from the site for each new subscriber.
// It isn't used after validUntil, when the first of its games stops being free.
function welcomeEmail(now) {
  const games = liveGames(now);
  const ends = games.map((g) => g.endsAt).filter(Boolean);
  const email = { validUntil: ends.length ? Math.min(...ends) : null, html: buildWelcomeHtml(games), text: buildWelcomeText(games) };
  return `${JSON.stringify(email)}\n`;
}

function buildSite(now = Date.now()) {
  const history = readHistory();
  const past = PAST_FILES.filter((f) => fs.existsSync(f)).flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8")));
  const games = allGames(history, past);
  const extras = shownExtras(readExtras(), now);
  const listChanged = writeIfChanged(path.join(DOCS, "free-games.html"), renderList(games, now, undefined, extras));
  const pages = { "/free-games": listChanged };
  for (const year of yearsOf(games)) {
    const changed = writeIfChanged(path.join(DOCS, `${yearPath(year)}.html`), renderList(games, now, year));
    if (games.filter((g) => yearOf(g) === year).length >= MIN_INDEXED) pages[yearPath(year)] = changed;
  }
  // The same pages in other languages, in a folder each (docs/es/free-games.html and so on).
  for (const lang of i18n.CODES.filter((c) => c !== "en")) {
    const { prefix } = i18n.LANGS[lang];
    const dir = path.join(DOCS, prefix.slice(1));
    fs.mkdirSync(dir, { recursive: true });
    pages[`${prefix}/free-games`] = writeIfChanged(path.join(dir, "free-games.html"), renderList(games, now, undefined, extras, lang));
    for (const year of yearsOf(games)) {
      const changed = writeIfChanged(path.join(dir, `${yearPath(year).slice(1)}.html`), renderList(games, now, year, [], lang));
      if (games.filter((g) => yearOf(g) === year).length >= MIN_INDEXED) pages[`${prefix}${yearPath(year)}`] = changed;
    }
  }
  const index = games.map((g) => ({ title: g.title, url: g.url, info: `${LABEL[g.kind] || "Free"} · ${seen(g)}` }));
  writeIfChanged(path.join(DOCS, "games-index.json"), `${JSON.stringify(index)}\n`);
  Object.assign(pages, writeGamePages(games, now));
  Object.assign(pages, writeOtherPages((lang) => renderHome(history, now, games, extras, false, lang)));

  const indexFile = path.join(DOCS, "index.html");
  const home = fs.readFileSync(indexFile, "utf8");
  if (!home.includes("<!-- free-now:start")) throw new Error("free-now markers missing from docs/index.html");
  const english = localHome(home, history, now, games, extras, "en");
  const homeChanged = writeIfChanged(indexFile, english);
  const missing = i18n.missingPhrases(english);
  if (missing.length) console.warn(`::warning::docs/index.html changed: translate ${missing.join(", ")} in server/i18n.js`);
  for (const lang of i18n.CODES.filter((c) => c !== "en")) {
    const { prefix } = i18n.LANGS[lang];
    pages[`${prefix}/`] = writeIfChanged(path.join(DOCS, prefix.slice(1), "index.html"), translatedHome(english, history, now, games, extras, lang));
  }

  // The welcome page (shown after signing up) has the same section.
  const welcomeFile = path.join(DOCS, "welcome.html");
  if (fs.existsSync(welcomeFile)) {
    const welcome = fs.readFileSync(welcomeFile, "utf8");
    writeIfChanged(
      welcomeFile,
      welcome.replace(/<!-- free-now:start[\s\S]*?<!-- free-now:end -->/, renderHome(history, now, games, extras)),
    );
  }

  writeIfChanged(path.join(DOCS, "welcome-email.json"), welcomeEmail(now));

  updateSitemap({ ...pages, "/": homeChanged }, now);
  return { listChanged, homeChanged };
}

// Writes docs/game/<slug>.html for each game with a page and removes pages of games that no
// longer have one. Returns the pages for the sitemap: a game page counts as changed when its
// file did.
const GAME_DIR = path.join(DOCS, "game");
// The signup form from docs/index.html (the one shown when Mailjet's is blocked), in a language:
// the same swaps as the translated home pages (LANGS[lang].home). Game pages show it under the answer.
function signupForm(lang) {
  const block = fs.readFileSync(path.join(DOCS, "index.html"), "utf8").match(/<div id="backup" hidden>[\s\S]*?<\/div>\s*(?=<script src="\/signup\.js")/)?.[0];
  if (!block) throw new Error("signup form (#backup) missing from docs/index.html");
  let html = block.trim();
  if (lang !== "en") for (const [key, text] of Object.entries(i18n.LANGS.en.home)) html = html.replace(i18n.phrase(text), () => i18n.LANGS[lang].home[key]);
  return html;
}

function writeGamePages(games, now) {
  const pages = gamePages.gamePages(games);
  const info = gamePages.readInfo();
  const years = yearsOf(games).filter((y) => games.filter((g) => yearOf(g) === y).length >= MIN_INDEXED);
  const changed = {};
  // English in docs/game/, the other languages in docs/<prefix>/game/.
  const forms = Object.fromEntries(i18n.CODES.map((c) => [c, signupForm(c)]));
  for (const lang of i18n.CODES) {
    const { prefix } = i18n.LANGS[lang];
    const dir = path.join(DOCS, prefix.slice(1), "game");
    fs.mkdirSync(dir, { recursive: true });
    const keep = new Set();
    for (const page of pages.values()) {
      keep.add(`${page.slug}.html`);
      changed[`${prefix}${page.path}`] = writeIfChanged(path.join(dir, `${page.slug}.html`), gamePages.render(page, pages, now, info, years, lang, forms[lang]));
    }
    for (const file of fs.readdirSync(dir)) if (file.endsWith(".html") && !keep.has(file)) fs.unlinkSync(path.join(dir, file));
  }
  return changed;
}

// The parts of the home page that depend on the language: the free games section, the
// description (and its copies for sharing), the structured data for what's free now (in the
// <script id="free-now-data"> before </head>, game-pages.js), the language menu and the hreflang links.
function localHome(html, history, now, games, extras, lang) {
  const head = gamePages.homeHead(history.filter((g) => isLive(g, now)), lang);
  const quoted = esc(head.description);
  return html
    .replace(/<!-- free-now:start[\s\S]*?<!-- free-now:end -->/, renderHome(history, now, games, extras, true, lang))
    .replace(/<!-- lang-menu:start -->[\s\S]*?<!-- lang-menu:end -->/, `<!-- lang-menu:start -->${i18n.switcher("/", lang)}<!-- lang-menu:end -->`)
    .replace(/(<meta name="description" content=")[^"]*"/, `$1${quoted}"`)
    .replace(/(<meta property="og:description" content=")[^"]*"/, `$1${quoted}"`)
    .replace(/(<meta name="twitter:description" content=")[^"]*"/, `$1${quoted}"`)
    .replace(/\s*<link rel="alternate" hreflang="[^"]*" href="[^"]*" \/>/g, "")
    .replace(/(<link rel="canonical" href="[^"]*" \/>)/, `$1\n    ${i18n.alternates(SITE, "/")}`)
    .replace(/\s*<script type="application\/ld\+json" id="free-now-data">[\s\S]*?<\/script>/, "")
    .replace("</head>", head.structuredData ? `    <script type="application/ld+json" id="free-now-data">${head.structuredData}</script>\n  </head>` : "</head>");
}

// The home page in another language: each English text of docs/index.html swapped for the
// language's (i18n.js), its language, address and links set, our own signup form (signup.js,
// translated) instead of Mailjet's English one, and the free games section in that language.
// A text that's missing is left in English and reported, so the build still works.
// The other pages, hand-written in English (docs/advertise.html...) and translated with
// server/pages-i18n.json into docs/<prefix>/advertise.html and so on (page-i18n.js, the same as
// on the Epic site). /confirm and /welcome are opened after signing up on a page in that language
// (signup.js), so they aren't in the sitemap; the welcome page's free games section is the
// language's own (live). Returns the pages for the sitemap.
const OTHER_PAGES = [
  { path: "/advertise" }, { path: "/privacy-policy", legal: true }, { path: "/terms-and-conditions", legal: true },
  { path: "/confirm", hidden: true, menu: false }, { path: "/welcome", hidden: true },
];
const PAGE_NAMES = [["Steam Free Games Mail", "{site}"], ["SteamFreeGamesMail", "{siteId}"], ["steamfreegamesmail.com", "{domain}"]];
function writeOtherPages(live) {
  const opts = {
    SITE, LANGS: i18n.LANGS, CODES: i18n.CODES, switcher: i18n.switcher, names: PAGE_NAMES,
    dict: pageI18n.readDict(path.join(__dirname, "pages-i18n.json")), missing: new Set(),
    translated: (p) => !/^\/admin/.test(p) && !/\.\w+$/.test(p),
    navEnd: /<\/div>(?=\s*<\/div>\s*<\/nav>)/, legalClass: "mt-2 text-sm text-steam-muted",
  };
  const changed = {};
  for (const { path: p, legal, menu, hidden } of OTHER_PAGES) {
    const file = path.join(DOCS, `${p.slice(1)}.html`);
    let english = pageI18n.localize(fs.readFileSync(file, "utf8"), p, "en", { ...opts, menu });
    if (!english.includes("lang-menu.css")) english = english.replace("</head>", '  <link href="/styles/lang-menu.css" rel="stylesheet" />\n  </head>');
    const wrote = writeIfChanged(file, english);
    if (!hidden) changed[p] = wrote;
    for (const code of i18n.CODES.filter((c) => c !== "en")) {
      const { prefix } = i18n.LANGS[code];
      const done = writeIfChanged(path.join(DOCS, prefix.slice(1), `${p.slice(1)}.html`), pageI18n.page(english, p, code, { ...opts, legal, menu, live }));
      if (!hidden) changed[`${prefix}${p}`] = done;
    }
  }
  if (opts.missing.size) console.warn(`::warning::translate in server/pages-i18n.json: ${[...opts.missing].join(" | ")}`);
  return changed;
}

function translatedHome(english, history, now, games, extras, lang) {
  const t = i18n.LANGS[lang];
  const url = `${SITE}${t.prefix}/`;
  let html = english;
  for (const [key, text] of Object.entries(i18n.LANGS.en.home)) html = html.replace(i18n.phrase(text), () => t.home[key]);
  html = html
    .replace(/\s*<iframe[^>]*>[\s\S]*?<\/iframe>/, "")
    .replace(/\s*<script type="text\/javascript" src="https:\/\/app\.mailjet\.com\/[^"]*"[^>]*><\/script>/, "")
    .replace('<div id="backup" hidden>', '<div id="backup">')
    .replace('<html lang="en">', `<html lang="${t.hreflang}"${t.dir === "rtl" ? ' dir="rtl"' : ""}>`)
    .replace('content="en_US"', `content="${t.og}"`)
    .replace(/(<link rel="canonical" href=")[^"]*"/, `$1${url}"`)
    .replace(/(property="og:url" content=")[^"]*"/, `$1${url}"`)
    .replace(/href="\/(free-games|advertise|privacy-policy|terms-and-conditions)"/g, `href="${t.prefix}/$1"`)
    .replace(/href="\/#subscribe"/g, `href="${t.prefix}/#subscribe"`)
    .replace(/(<a href="https:\/\/(?:(?:epic|steam|gog)free|free)gamesmail\.com)\/(?=["?])/g, `$1${t.prefix}/`) // the other sites, in this language
    .replace('<a href="/" aria-current="page"', `<a href="${t.prefix}/" aria-current="page"`)
    .replace(/"@id": "https:\/\/steamfreegamesmail\.com\/#faq",(\s*)"url": "https:\/\/steamfreegamesmail\.com\/"/, `"@id": "${url}#faq",$1"url": "${url}",$1"inLanguage": "${t.hreflang}"`);
  return localHome(html, history, now, games, extras, lang);
}

// Tells search engines when the generated pages last changed. Only the pages that just
// changed get today's date, so a quiet day leaves the sitemap (and the repo) alone.
function updateSitemap(changed, now) {
  const file = path.join(DOCS, "sitemap.xml");
  const day = dayOf(now);
  let xml = fs.readFileSync(file, "utf8");
  // Game pages that no longer exist.
  xml = xml.replace(/ *<url><loc>[^<]*\/game\/([^<]*)<\/loc>.*\n/g, (line, slug) => (`/game/${slug}` in changed ? line : ""));
  for (const [page, didChange] of Object.entries(changed)) {
    const loc = `${SITE}${page}`;
    const entry = new RegExp(`(<loc>${loc.replace(/\./g, "\\.")}</loc><lastmod>)[^<]*(</lastmod>)`);
    if (!entry.test(xml)) {
      xml = xml.replace("</urlset>", `  <url><loc>${loc}</loc><lastmod>${day}</lastmod></url>\n</urlset>`);
      continue;
    }
    if (!didChange) continue;
    xml = xml.replace(entry, `$1${day}$2`);
  }
  fs.writeFileSync(file, xml);
}

module.exports = { buildSite, liveGames, renderHome, renderList, esc, seen, ends, isLive, localTime, yearPath, cssVersion, SITE, allGames, PAST_FILES };

if (require.main === module) {
  const { listChanged, homeChanged } = buildSite();
  console.log(
    `free-games.html ${listChanged ? "updated" : "unchanged"}, index.html ${homeChanged ? "updated" : "unchanged"}`,
  );
}
