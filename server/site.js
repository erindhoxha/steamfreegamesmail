// Builds the parts of the website that come from data/history.json:
//   docs/free-games.html             the latest free Steam games, with links to each year and search
//   docs/free-steam-games-<year>.html   one page per year, by month. Giveaways from before our own checks
//                                    began are in data/past.json (see import-past.js)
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
const { buildWelcomeHtml, buildWelcomeText } = require("./email");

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

// Free now: seen by today's or yesterday's check (the checker runs every 30 minutes, so a game
// that stopped being free stops being seen), and its end time, if known, hasn't passed.
const isLive = (g, now) => g.lastSeen >= dayOf(now - DAY_MS) && (!g.endsAt || g.endsAt > now);

const thumb = (g, size) => {
  const letter = esc((g.title.match(/[A-Za-z0-9]/) || ["?"])[0].toUpperCase());
  const img = g.image
    ? `<img src="${esc(g.image)}" alt="" loading="lazy" class="absolute inset-0 h-full w-full object-cover" onerror="this.remove()" />`
    : "";
  return `<span class="relative flex ${size} shrink-0 items-center justify-center overflow-hidden rounded-md bg-steam-panel font-bold text-steam-muted" aria-hidden="true">${letter}${img}</span>`;
};

// ---- Home page section -----------------------------------------------------------------

const BUTTON =
  "mt-4 inline-flex items-center gap-2 rounded-md border border-steam-panel bg-steam-header/60 px-4 py-2 font-semibold text-steam-ink hover:border-steam-link hover:bg-steam-panel/60";

function homeRow(g) {
  const label = g.kind === "keep" ? "Claim" : "Play";
  const detail = g.endsAt ? `Until ${esc(ends(g.endsAt))}` : "For a limited time";
  return `
          <a href="${esc(g.url)}" target="_blank" rel="noopener" class="group mt-4 flex w-full md:max-w-md items-center gap-4 rounded-lg border border-steam-panel bg-steam-header/60 p-3 hover:border-steam-link">
            ${thumb(g, "h-[52px] w-[112px]")}
            <span class="min-w-0 flex-1">
              <span class="block truncate font-bold text-steam-ink">${esc(g.title)}</span>
              <span class="block text-sm text-steam-muted">${LABEL[g.kind] || "Free"} · ${detail}</span>
              ${g.kind === "keep" && g.price ? `<span class="block text-sm"><span class="text-steam-muted line-through">${esc(g.price)}</span>&nbsp; <strong class="text-steam-ink">Free</strong></span>` : ""}
            </span>
            <span class="hidden shrink-0 pr-2 text-sm font-semibold text-steam-link group-hover:underline sm:inline">${label} &rarr;</span>
          </a>`;
}

function renderHome(history, now) {
  const live = history
    .filter((g) => isLive(g, now))
    .sort(
      (a, b) => (a.kind === "keep" ? 0 : 1) - (b.kind === "keep" ? 0 : 1) || b.firstSeen.localeCompare(a.firstSeen),
    );
  const body = live.length
    ? live.map(homeRow).join("")
    : `
          <p class="mt-4 w-full md:max-w-md">Nothing is free on Steam right now. Giveaways come at random and often last only a day or two, which is what the email is for.</p>`;
  return `<!-- free-now:start (generated by server/site.js, don't edit by hand) -->
        <div>
          <h2 class="text-xl font-bold text-steam-ink">Steam free games right now</h2>
          <p class="mt-1 text-sm text-steam-muted">Checked every 30 minutes.</p>${body}
          <a href="/free-games" class="${BUTTON}">Every free game we've found <span aria-hidden="true">&rarr;</span></a>
        </div>
        <!-- free-now:end -->`;
}

// ---- List page --------------------------------------------------------------------------

function listRow(g, now) {
  const live = isLive(g, now);
  return `
            <li data-name="${esc(g.title.toLowerCase())}">
              <a class="flex items-center gap-4 rounded-lg p-2 hover:bg-steam-panel/50" href="${esc(g.url)}" target="_blank" rel="noopener">
                ${thumb(g, "h-[45px] w-[96px]")}
                <span class="min-w-0 flex-1">
                  <span class="block font-semibold text-steam-ink">${esc(g.title)}${live ? ` <span class="ml-1 whitespace-nowrap rounded border border-steam-link px-1.5 text-xs font-semibold text-steam-link">Free now</span>` : ""}</span>
                  <span class="block text-sm text-steam-muted">${LABEL[g.kind] || "Free"} · ${esc(seen(g))}${g.kind === "keep" && g.price ? ` · normally ${esc(g.price)}` : ""}</span>
                </span>
                <span class="text-steam-muted" aria-hidden="true">&rarr;</span>
              </a>
            </li>`;
}

// Structured data for the list page: a collection page within the site, and a breadcrumb trail
// (Home > Free games) that Google can show in search results. "<" is escaped so a game name can't
// close the script tag.
function structuredData(url, name, description, year) {
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": url,
        url,
        name,
        description,
        inLanguage: "en",
        isPartOf: { "@id": `${SITE}/#website` },
        breadcrumb: { "@id": `${url}#breadcrumb` },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
          { "@type": "ListItem", position: 2, name: "Free games", item: `${SITE}/free-games` },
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

// One year's page, or without a year the main page with the latest months.
function renderList(games, now, year) {
  const years = yearsOf(games);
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
  const updated = new Date(now).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

  const sections = [...months.entries()]
    .map(
      ([key, list]) => `
        <details class="month border-b border-steam-panel" open>
          <summary class="-mx-2 my-1 flex cursor-pointer list-none items-baseline justify-between gap-3 rounded-lg p-3 text-lg font-bold text-steam-ink hover:bg-steam-panel/50">
            <span>${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}</span>
            <span class="text-sm font-normal text-steam-muted">${list.length} ${list.length === 1 ? "game" : "games"}</span>
          </summary>
          <ul class="mb-3">${list.map((g) => listRow(g, now)).join("")}
          </ul>
        </details>`,
    )
    .join("");

  // The same buttons as the Epic site.
  const yearButton = (href, label, current) =>
    `<a href="${href}"${current ? ' aria-current="page"' : ""} class="rounded-md border px-2.5 py-1 text-sm ${current ? "border-steam-link font-semibold text-steam-ink" : "border-steam-panel bg-steam-header/60 hover:border-steam-link hover:text-steam-ink"}">${label}</a>`;
  const yearLinks = [
    yearButton("/free-games", "Latest", !year),
    ...years.map((y) => yearButton(yearPath(y), y, y === year)),
  ].join("\n        ");

  const soFar = year === years[0] ? " so far" : "";
  const count = `${shown.length} ${shown.length === 1 ? "game" : "games"}`;
  const url = `${SITE}${year ? yearPath(year) : "/free-games"}`;
  const title = year
    ? `Free Steam Games ${year}: List of Past Giveaways by Month`
    : "Past Free Steam Games: Latest Giveaways and Lists by Year";
  const description = year
    ? `${count} we know of that ${shown.length === 1 ? "was" : "were"} free on Steam in ${year}${soFar}, month by month, with the dates of each giveaway.`
    : `The latest paid Steam games that were free, with dates, and a list for every year since ${firstYear}: ${games.length} games in all. Updated when a new one appears.`;
  const h1 = year ? `Free Steam games in ${year}` : "Past and current free Steam games";

  return `<!DOCTYPE html>
<!-- Generated by server/site.js from data/history.json and data/past.json. Edit those, not this file. -->
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <link rel="canonical" href="${url}" />
    <meta name="robots" content="${year && shown.length < MIN_INDEXED ? "noindex" : "index"}, follow" />
    <meta name="theme-color" content="#171a21" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
    <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />
    <link rel="manifest" href="/site.webmanifest" />
    <link href="/styles/output.css?v=${cssVersion()}" rel="stylesheet" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Steam Free Games Mail" />
    <meta property="og:locale" content="en_US" />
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
      summary::-webkit-details-marker { display: none; }
      summary::before { content: "+"; width: 16px; color: #8f98a0; font-weight: 400; }
      details[open] > summary::before { content: "\\2212"; }
      summary > span:first-child { flex: 1; }
    </style>
    ${structuredData(url, title, description, year)}
  </head>
  <body class="bg-steam-bg text-steam-text overflow-x-hidden">
    <nav class="border-b border-steam-panel/60 bg-steam-header/40 text-[15px] font-semibold max-[360px]:text-sm" aria-label="Main">
      <div class="mx-auto flex h-16 max-w-screen-sm items-center justify-between gap-3 px-4 max-[360px]:gap-2 max-[360px]:px-3">
        <a href="/" class="flex items-center gap-2 whitespace-nowrap rounded-md font-bold text-steam-ink outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link"><img src="/favicon.svg" alt="" width="24" height="24" class="h-6 w-6 flex-none" /><span class="max-[480px]:sr-only">Steam Free Games Mail</span></a>
        <div class="flex items-center gap-1 max-[360px]:gap-0">
          <a href="/free-games"${year ? "" : ' aria-current="page"'} class="rounded-md px-2.5 py-1.5 whitespace-nowrap outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link max-[480px]:px-2 max-[360px]:px-1.5 bg-steam-panel text-steam-ink">Free games</a>
          <a href="/advertise" class="rounded-md px-2.5 py-1.5 whitespace-nowrap outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link max-[480px]:px-2 max-[360px]:px-1.5 hover:bg-steam-panel hover:text-steam-ink">Advertise</a>
          <a href="/#subscribe" class="rounded-md px-2.5 py-1.5 whitespace-nowrap outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link max-[480px]:px-2 max-[360px]:px-1.5 ml-1 bg-steam-buy text-white hover:bg-[#4c690d]">Subscribe</a>
        </div>
      </div>
    </nav>
    <main id="main" class="mx-auto w-full max-w-screen-sm px-4 pb-16 pt-8">
      <h1 class="text-3xl font-bold text-steam-ink">${h1}</h1>
      <p class="mt-3">
        Paid games that were free to keep, and free weekends where you could play for free for a few days.
        ${year ? `${count} in ${year}${soFar}, month by month.` : `These are the latest. Pick a year for older ones: ${games.length} games in all, back to ${firstYear}.`}
      </p>
${
        year && year < "2026"
          ? ""
          : `      <p class="mt-2">
        Since November 2026 the dates are when our 30-minute check first and last saw each offer.
      </p>
`
      }      <p class="mt-2 text-sm text-steam-muted">Updated ${updated}</p>
      <nav class="mt-4 flex flex-wrap gap-1.5" aria-label="Free games by year">
        ${yearLinks}
      </nav>

      <div class="sticky top-0 z-10 -mx-4 mb-2 mt-7 border-b border-steam-panel bg-steam-bg px-4 py-3">
        <input id="q" type="search" placeholder="Search all ${games.length} games" aria-label="Search games from every year"
          class="h-10 w-full rounded-lg border border-steam-panel bg-steam-header/60 px-3 text-steam-ink placeholder:text-steam-muted focus:border-steam-link focus:outline-none" />
      </div>
      <p id="empty" class="text-steam-muted" role="status" hidden></p>
      <ul id="results" hidden></ul>
      <div id="list">${sections}
      </div>

      <div class="mt-10 rounded-lg border border-steam-panel p-5">
        <p class="font-bold text-steam-ink">Want the next one in your inbox?</p>
        <p class="mt-1">Steam giveaways often last a day or two. Steam Free Games Mail emails you when one appears.</p>
        <a href="/" class="mt-2 inline-block text-steam-link underline">Sign up for free &rarr;</a>
      </div>
      <p class="mt-8 text-sm text-steam-muted">Not affiliated with Valve Corporation or Steam. Images from Steam.</p>
    </main>
    <script>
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
          say(found.length ? "" : "No games match that search.");
        }).catch(function () {
          results.textContent = "";
          say("Search isn't working right now. Please try again.");
        });
      }
      q.addEventListener("focus", function () { load().catch(function () {}); });
      q.addEventListener("input", search);
    </script>
  </body>
</html>
`;
}

// Writes the file only if it changed. The list page shows "Updated <date>", which would
// change every day on its own, so that line is ignored when comparing.
function writeIfChanged(file, content) {
  const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const strip = (s) => s.replace(/Updated [A-Z][a-z]+ \d+, \d{4}/, "");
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
  const listChanged = writeIfChanged(path.join(DOCS, "free-games.html"), renderList(games, now));
  const pages = { "/free-games": listChanged };
  for (const year of yearsOf(games)) {
    const changed = writeIfChanged(path.join(DOCS, `${yearPath(year)}.html`), renderList(games, now, year));
    if (games.filter((g) => yearOf(g) === year).length >= MIN_INDEXED) pages[yearPath(year)] = changed;
  }
  const index = games.map((g) => ({ title: g.title, url: g.url, info: `${LABEL[g.kind] || "Free"} · ${seen(g)}` }));
  writeIfChanged(path.join(DOCS, "games-index.json"), `${JSON.stringify(index)}\n`);

  const indexFile = path.join(DOCS, "index.html");
  const home = fs.readFileSync(indexFile, "utf8");
  if (!home.includes("<!-- free-now:start")) throw new Error("free-now markers missing from docs/index.html");
  const homeChanged = writeIfChanged(
    indexFile,
    home.replace(/<!-- free-now:start[\s\S]*?<!-- free-now:end -->/, renderHome(history, now)),
  );

  // The welcome page (shown after signing up) has the same section.
  const welcomeFile = path.join(DOCS, "welcome.html");
  if (fs.existsSync(welcomeFile)) {
    const welcome = fs.readFileSync(welcomeFile, "utf8");
    writeIfChanged(
      welcomeFile,
      welcome.replace(/<!-- free-now:start[\s\S]*?<!-- free-now:end -->/, renderHome(history, now)),
    );
  }

  writeIfChanged(path.join(DOCS, "welcome-email.json"), welcomeEmail(now));

  updateSitemap({ ...pages, "/": homeChanged }, now);
  return { listChanged, homeChanged };
}

// Tells search engines when the generated pages last changed. Only the pages that just
// changed get today's date, so a quiet day leaves the sitemap (and the repo) alone.
function updateSitemap(changed, now) {
  const file = path.join(DOCS, "sitemap.xml");
  const day = dayOf(now);
  let xml = fs.readFileSync(file, "utf8");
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

module.exports = { buildSite, liveGames };

if (require.main === module) {
  const { listChanged, homeChanged } = buildSite();
  console.log(
    `free-games.html ${listChanged ? "updated" : "unchanged"}, index.html ${homeChanged ? "updated" : "unchanged"}`,
  );
}
