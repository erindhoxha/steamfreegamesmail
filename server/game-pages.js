// One page for each Steam game that was free more than once (to keep, or a free weekend), at
// docs/game/<slug>.html, for people searching "is <game> free on Steam". It answers that first,
// then lists every time the game was free, with what the game is (from Steam's store data,
// saved in data/game-info.json). A game free only once would be a thin page with nothing on it
// the lists don't show, so it has none.
// site.js writes the pages on every build; check-free-games.js looks up new games' details first.
const fs = require("fs");
const path = require("path");
const axios = require("axios");

const INFO_FILE = path.join(__dirname, "..", "data", "game-info.json");
const RETRY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const site = () => require("./site"); // site.js requires this file too

const slugify = (title) =>
  title
    .replace(/[®™]/g, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/&/g, " and ")
    .replace(/\+/g, " plus ")
    .replace(/['’.]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// "Tom Clancy's Ghost Recon Wildlands", without the ® and ™ some store titles carry.
const clean = (title) => title.replace(/[®™]/g, "").replace(/\s+/g, " ").trim();

// Map of appId -> { appId, slug, path, title, giveaways (newest first) }. Demos don't count.
function gamePages(games) {
  const byApp = new Map();
  for (const g of games) {
    if (g.kind === "demo" || !g.appId) continue;
    if (!byApp.has(g.appId)) byApp.set(g.appId, []);
    byApp.get(g.appId).push(g);
  }
  const pages = new Map();
  const slugs = new Set();
  for (const [appId, list] of byApp) {
    if (list.length < 2) continue;
    const giveaways = [...list].sort((a, b) => b.firstSeen.localeCompare(a.firstSeen));
    let slug = slugify(giveaways[0].title) || appId;
    if (slugs.has(slug)) slug = `${slug}-${appId}`;
    slugs.add(slug);
    pages.set(appId, { appId, slug, path: `/game/${slug}`, title: giveaways[0].title, giveaways });
  }
  return pages;
}

// ---- What the game is, from Steam ---------------------------------------------------------

const tidy = (s = "") =>
  s
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// The first sentences of a description, up to about 300 characters.
function short(s) {
  const text = tidy(s);
  if (text.length <= 320) return text;
  let out = "";
  for (const sentence of text.match(/[^.!?…]+[.!?…]+["'”’)]*\s*/g) || [text]) {
    if (out && (out + sentence).length > 320) break;
    out += sentence;
  }
  return out.length > 320 ? `${out.slice(0, out.lastIndexOf(" ", 300))}…` : out.trim();
}

// Steam's names for the site's languages (i18n.js). Steam has no Hindi, so those pages keep English.
const STEAM_LANG = { es: "spanish", "pt-br": "brazilian", de: "german", tr: "turkish", pl: "polish", ru: "russian", ar: "arabic", zh: "schinese", ja: "japanese" };
// Steam blocks a caller that asks too often, and the checks need it for finding free games, so each
// run looks up at most this many descriptions in other languages, spaced out. The rest follow in
// later runs (every 30 minutes); until then those pages show the English one.
const TRANSLATIONS_PER_RUN = 40;
const TRANSLATION_GAP_MS = 1500;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchInfo(appId, l = "en") {
  const res = await axios.get("https://store.steampowered.com/api/appdetails", {
    params: { appids: appId, cc: "us", l },
    timeout: 10000,
  });
  const data = res.data?.[appId]?.data;
  if (!data?.short_description) return null;
  const price = data.price_overview;
  return {
    description: short(data.short_description),
    developer: tidy((data.developers || []).join(", ")),
    publisher: tidy((data.publishers || []).join(", ")),
    // The normal US price, even during a sale. Free-to-play games have none.
    price: price && !data.is_free ? `$${(price.initial / 100).toFixed(2)}` : "",
  };
}

const readInfo = () => (fs.existsSync(INFO_FILE) ? JSON.parse(fs.readFileSync(INFO_FILE, "utf8")) : {});

// Looks up the games with a page that aren't saved yet (or weren't found a month ago) and saves
// them. Never throws: a game that can't be looked up has no description until a later run.
async function updateInfo(games, now = Date.now()) {
  const info = readInfo();
  let changed = false;
  let translations = 0;
  for (const page of gamePages(games).values()) {
    const saved = info[page.appId];
    if (saved?.description) {
      // The description in each other language (saved.t), looked up once: "" when Steam has none.
      saved.t ||= {};
      for (const [lang, l] of Object.entries(STEAM_LANG)) {
        if (lang in saved.t || translations >= TRANSLATIONS_PER_RUN) continue;
        translations++;
        try {
          await pause(TRANSLATION_GAP_MS);
          const found = await fetchInfo(page.appId, l);
          saved.t[lang] = found?.description && found.description !== saved.description ? found.description : "";
          changed = true;
        } catch {
          // try again on the next run
        }
      }
      continue;
    }
    if (saved && now - new Date(saved.checked).getTime() < RETRY_DAYS * DAY_MS) continue;
    let found = null;
    try {
      found = await fetchInfo(page.appId);
    } catch {
      found = null;
    }
    info[page.appId] = found || { checked: new Date(now).toISOString().slice(0, 10) };
    changed = true;
  }
  if (changed) {
    const sorted = Object.fromEntries(Object.entries(info).sort(([a], [b]) => Number(a) - Number(b)));
    fs.writeFileSync(INFO_FILE, `${JSON.stringify(sorted, null, 2)}\n`);
  }
  return info;
}

// ---- The page ----------------------------------------------------------------------------

const { GS } = require("./game-i18n");
const count = (list, kind) => list.filter((g) => g.kind === kind).length;

// "2 giveaways and 3 free weekends", in the page's language.
function tally(list, lang = "en") {
  const t = i18n.LANGS[lang];
  const parts = [];
  if (count(list, "keep")) parts.push(t.keeps(count(list, "keep")));
  if (count(list, "weekend")) parts.push(t.weekends(count(list, "weekend")));
  return i18n.and(parts, t.and);
}

const what = (g, lang = "en") => (g.kind === "keep" ? GS[lang].kindKeep : GS[lang].kindWeekend);
const seenIn = (g, lang) => (lang === "en" ? site().seen(g) : i18n.seenIn(lang, g));

// The description in the page's language, or the English one (and whether it's English).
function describe(entry, lang) {
  const local = lang !== "en" && entry?.t?.[lang];
  return { text: local || entry?.description || "", english: lang !== "en" && !local };
}

// The longest wait between two of its free dates ("" if under a month).
function longestGap(list, lang = "en") {
  let longest = 0;
  for (let i = 1; i < list.length; i++) longest = Math.max(longest, new Date(list[i - 1].firstSeen) - new Date(list[i].lastSeen));
  const months = Math.floor(longest / (30.44 * DAY_MS));
  if (months >= 24) return GS[lang].years(Math.floor(months / 12));
  return months >= 1 ? GS[lang].months(months) : "";
}

// Is it free now? A page only changes when the site is rebuilt, so a "yes" with a known end
// also carries what to say once it's over (the script at the bottom swaps it in).
function answer(page, now, lang = "en") {
  const { esc, isLive, localTime } = site();
  const w = GS[lang];
  const name = esc(clean(page.title));
  const live = page.giveaways.find((g) => isLive(g, now));
  const past = page.giveaways.filter((g) => g !== live);
  // "The last was Oct 3, 2026.", naming which kind only when the game has had both.
  const notNow = (list) => {
    const mixed = count(list, "keep") && count(list, "weekend");
    return w.notNow(name, tally(list, lang), mixed ? what(list[0], lang) : "", esc(seenIn(list[0], lang)));
  };
  if (!live) return `<p class="answer">${notNow(page.giveaways)}</p>`;
  const time = live.endsAt && (lang === "en" ? localTime(live.endsAt) : `<time datetime="${new Date(live.endsAt).toISOString()}" data-local>${i18n.endsIn(lang, live.endsAt)}</time>`);
  const until = time ? w.until(time) : "";
  const yes = live.kind === "keep" ? w.yesKeep(until) : w.yesWeekend(until);
  return `<p class="answer"${live.endsAt ? ` data-until="${new Date(live.endsAt).toISOString()}"` : ""}>${yes}</p>${
    live.endsAt && past.length ? `
      <p class="answer" data-after hidden>${notNow([live, ...past])}</p>` : ""
  }`;
}

function dateRow(g, years, lang = "en") {
  const { esc, yearPath } = site();
  const t = i18n.LANGS[lang];
  const year = g.firstSeen.slice(0, 4);
  const when = esc(seenIn(g, lang));
  const label = years.includes(year) ? `<a href="${t.prefix}${yearPath(year)}">${when}</a>` : when;
  const details = [t.label[g.kind === "keep" ? "keep" : "weekend"], g.kind === "keep" && g.price && t.normally(i18n.priceIn(lang, g.price))].filter(Boolean).join(" · ");
  return `
          <li><span class="name">${label}</span><span class="sub">${esc(details)}</span></li>`;
}

const monthYear = (day, lang = "en") => new Date(`${day}T00:00:00Z`).toLocaleDateString(i18n.LANGS[lang].locale, { month: "short", year: "numeric", timeZone: "UTC" });

function card(p, info, lang = "en") {
  const { esc } = site();
  const name = clean(p.title);
  const image = p.giveaways.find((g) => g.image)?.image;
  const letter = esc((name.match(/[A-Za-z0-9]/) || ["?"])[0].toUpperCase());
  const blurb = describe(info[p.appId], lang);
  return `
        <a class="card" href="${i18n.LANGS[lang].prefix}${p.path}">
          <span class="pic" aria-hidden="true">${letter}${image ? `<img src="${esc(image)}" alt="${esc(name)}" aria-hidden="true" loading="lazy" decoding="async" onerror="this.remove()">` : ""}</span>
          <span class="body">
            <span class="title">${esc(name)}</span>${blurb.text ? `
            <span class="blurb"${blurb.english ? ' lang="en"' : ""}>${esc(blurb.text)}</span>` : ""}
            <span class="when">${esc(tally(p.giveaways, lang))}${esc(GS[lang].last(monthYear(p.giveaways[0].lastSeen, lang)))}</span>
          </span>
        </a>`;
}

function structuredData(page, url, title, description, about, lang = "en") {
  const { SITE } = site();
  const t = i18n.LANGS[lang];
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": url,
        url,
        name: title,
        description,
        inLanguage: t.hreflang,
        isPartOf: { "@id": `${SITE}/#website` },
        breadcrumb: { "@id": `${url}#breadcrumb` },
        about: {
          "@type": "VideoGame",
          name: clean(page.title),
          url: `https://store.steampowered.com/app/${page.appId}/`,
          ...(about?.description ? { description: about.description } : {}),
          ...(about?.developer ? { author: { "@type": "Organization", name: about.developer } } : {}),
          ...(about?.publisher ? { publisher: { "@type": "Organization", name: about.publisher } } : {}),
        },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: t.homeCrumb, item: `${SITE}${t.prefix}/` },
          { "@type": "ListItem", position: 2, name: t.freeGames, item: `${SITE}${t.prefix}/free-games` },
          { "@type": "ListItem", position: 3, name: clean(page.title), item: url },
        ],
      },
    ],
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

// How many other games each page shows: 6 fills the grid on phones (2 across) and wider screens (3 across).
const OTHERS = 6;

// In English or another language (game-i18n.js), at /<prefix>/game/<slug>.
// form: the signup form in this language (site.js signupForm), shown right under the answer.
function render(page, pages, now, info, years, lang = "en", form = "") {
  const { esc, SITE, cssVersion } = site();
  const t = i18n.LANGS[lang];
  const w = GS[lang];
  const name = clean(page.title);
  const url = `${SITE}${t.prefix}${page.path}`;
  const about = info[page.appId]?.description ? info[page.appId] : null;
  const price = about?.price || page.giveaways.find((g) => g.kind === "keep" && g.price)?.price || "";
  const image = page.giveaways.find((g) => g.image)?.image || "";
  const store = `https://store.steampowered.com/app/${page.appId}/`;
  const gap = longestGap(page.giveaways, lang);
  const keeps = count(page.giveaways, "keep");
  const weekends = count(page.giveaways, "weekend");
  const text = describe(about, lang);
  const by = about ? w.by(about.developer, about.publisher !== about.developer && about.publisher) : "";
  const arrow = t.dir === "rtl" ? "&larr;" : "&rarr;";
  const counts = tally(page.giveaways, lang);

  const title = w.title(name, counts);
  const description = w.description(name, counts, page.giveaways.slice(0, 3).map((g) => seenIn(g, lang)).join("; "), page.giveaways.length > 3);
  const again = weekends ? w.againWeekend(name, counts, gap) : w.againKeep(name, keeps, gap);

  const byNewest = [...pages.values()].sort((a, b) => b.giveaways[0].firstSeen.localeCompare(a.giveaways[0].firstSeen) || a.slug.localeCompare(b.slug));
  const at = byNewest.indexOf(page);
  const others = [...byNewest.slice(at + 1), ...byNewest.slice(0, at)].slice(0, OTHERS);

  return `<!DOCTYPE html>
<!-- Generated by server/site.js and server/game-pages.js. Edit those, not this file. -->
<html lang="${t.hreflang}"${t.dir === "rtl" ? ' dir="rtl"' : ""}>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <link rel="canonical" href="${url}" />
    ${i18n.alternates(SITE, page.path)}
    <meta name="robots" content="index, follow" />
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
    <link href="/styles/signup.css" rel="stylesheet" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Steam Free Games Mail" />
    <meta property="og:locale" content="${t.og}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:image" content="${esc(image || `${SITE}/img/og-image.jpg?v=5`)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${esc(title)}" />
    <meta name="twitter:description" content="${esc(description)}" />
    <meta name="twitter:image" content="${esc(image || `${SITE}/img/og-image.jpg?v=5`)}" />
    <style>
      /* Steam's colours (tailwind.config.js): panel #2a475e, raised #1d2c3d, ink #dce4eb, text #aebbc7, muted #8f98a0, link #66c0f4. */
      h2 { margin: 36px 0 12px; color: #dce4eb; font-size: 20px; font-weight: 700; }
      .answer { margin: 12px 0; color: #dce4eb; font-size: 18px; }
      .answer strong { color: #fff; }
      .hero { display: block; width: 100%; aspect-ratio: 460 / 215; margin: 20px 0 12px; border-radius: 10px; background: #1d2c3d; object-fit: cover; }
      .about { margin: 0 0 6px; }
      .by { margin: 0 0 16px; color: #8f98a0; font-size: 14px; }
      .store { display: inline-flex; gap: 8px; color: #66c0f4; font-weight: 600; text-decoration: underline; }
      .dates { overflow: hidden; border: 1px solid #2a475e; border-radius: 12px; background: #1d2c3d; }
      .dates li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; padding: 12px 16px; }
      .dates li + li { border-top: 1px solid rgba(255, 255, 255, 0.06); }
      .dates .name { color: #dce4eb; font-weight: 600; }
      .dates a { color: inherit; text-decoration: none; }
      .dates a:hover { color: #66c0f4; text-decoration: underline; }
      .dates .sub { color: #8f98a0; font-size: 14px; }
      .others { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 12px; }
      .card { display: flex; flex-direction: column; overflow: hidden; border: 1px solid #2a475e; border-radius: 10px; background: #1d2c3d; color: inherit; text-decoration: none; transition: border-color 0.15s, background-color 0.15s; }
      .card:hover { border-color: #66c0f4; background: #233649; }
      .card:focus-visible { outline: 2px solid #66c0f4; outline-offset: 2px; }
      .card .pic { position: relative; display: flex; align-items: center; justify-content: center; aspect-ratio: 460 / 215; background: #2a475e; color: #8f98a0; font-size: 24px; font-weight: 700; }
      .card .pic img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
      .card .body { display: flex; flex: 1; flex-direction: column; gap: 4px; padding: 12px 14px 14px; }
      .card .title { color: #dce4eb; font-weight: 600; line-height: 1.3; }
      .card:hover .title { color: #66c0f4; }
      .card .blurb { display: -webkit-box; overflow: hidden; font-size: 14px; line-height: 1.45; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
      .card .when { margin-top: auto; padding-top: 6px; color: #8f98a0; font-size: 13px; }
      .signup { margin-top: 40px; padding: 20px; border: 1px solid #2a475e; border-radius: 8px; }
      .signup-top { margin: 4px 0 20px; }
      .signup-top #backup { margin: 4px 0 0; }
      .signup a, main > p a, footer a { color: #66c0f4; text-decoration: underline; }
    </style>
    ${structuredData(page, url, title, description, about, lang)}
  </head>
  <body class="bg-steam-bg text-steam-text overflow-x-hidden">
    <nav class="border-b border-steam-panel/60 bg-steam-header/40 text-[15px] font-semibold max-[360px]:text-sm" aria-label="Main">
      <div class="mx-auto flex h-16 max-w-screen-sm items-center justify-between gap-3 px-4 max-[360px]:gap-2 max-[360px]:px-3">
        <a href="${t.prefix}/" class="flex items-center gap-2 whitespace-nowrap rounded-md font-bold text-steam-ink outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link"><svg viewBox="0 0 512 512" width="24" height="24" class="h-6 w-6 flex-none" aria-hidden="true" focusable="false"><rect width="512" height="512" fill="#1B2838"/><path fill="none" stroke="#F1F4F8" stroke-width="64" d="M370 144H234a56 56 0 0 0 0 112h48a56 56 0 0 1 0 112H146"/></svg><span class="max-[560px]:sr-only">Steam Free Games Mail</span></a>
        <div class="flex items-center gap-1 max-[360px]:gap-0">
          <a href="${t.prefix}/free-games" class="rounded-md px-2.5 py-1.5 whitespace-nowrap outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link max-[560px]:px-2 max-[360px]:px-1.5 hover:bg-steam-panel hover:text-steam-ink">${esc(t.navAll)}</a>
          <a href="${t.prefix}/advertise" class="site-nav-advertise rounded-md px-2.5 py-1.5 whitespace-nowrap outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link max-[560px]:px-2 max-[360px]:px-1.5 hover:bg-steam-panel hover:text-steam-ink">${esc(t.navAdvertise)}</a>
          <a href="${t.prefix}/#subscribe" class="rounded-md px-2.5 py-1.5 whitespace-nowrap outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-steam-link max-[560px]:px-2 max-[360px]:px-1.5 ml-1 bg-steam-buy text-white hover:bg-[#4c690d]">${esc(t.navSubscribe)}</a>
          ${i18n.switcher(page.path, lang)}
        </div>
      </div>
    </nav>
    <main id="main" class="mx-auto w-full max-w-screen-sm px-4 pb-16 pt-8">
      <h1 class="text-3xl font-bold text-steam-ink">${esc(w.h1(name))}</h1>
      ${answer(page, now, lang)}${form ? `
      <div class="signup signup-top">
        <p class="font-bold text-steam-ink">${esc(w.signupTitle)}</p>
        ${form}
      </div>` : ""}
      ${image ? `<img class="hero" src="${esc(image)}" alt="${esc(name)}" decoding="async" onerror="this.remove()">` : ""}
      ${about ? `<p class="about"${text.english ? ' lang="en"' : ""}>${esc(text.text)}</p>
      <p class="by">${by ? `${esc(by.replace(/\.$/, ""))}. ` : ""}${esc(w.from)}</p>` : ""}
      ${price ? `<p>${esc(w.normallyOn(i18n.priceIn(lang, price)))}</p>` : ""}
      <a class="store" href="${store}" target="_blank" rel="noopener">${esc(w.seeOn(name))} <span aria-hidden="true">${arrow}</span></a>

      <h2>${esc(w.everyTime(name))}</h2>
      <ul class="dates">${page.giveaways.map((g) => dateRow(g, years, lang)).join("")}
      </ul>

      <h2>${esc(w.againTitle)}</h2>
      <p>${esc(again)}</p>

      <div class="signup">
        <p class="font-bold text-steam-ink">${esc(w.signupTitle)}</p>
        <p class="mt-1">${esc(w.signupText)}</p>
        <a href="${t.prefix}/#subscribe" class="mt-2 inline-block">${esc(t.signupLink)} ${arrow}</a>
      </div>

      <h2>${esc(w.othersTitle)}</h2>
      <div class="others">${others.map((p) => card(p, info, lang)).join("")}
      </div>
      <p class="mt-4"><a href="${t.prefix}/free-games">${esc(w.seeEvery)}</a></p>

      <footer class="mt-8 text-sm text-steam-muted">
        ${esc(w.footer)} <a href="${t.prefix}/privacy-policy">${esc(lang === "en" ? "Privacy Policy" : require("./pages-i18n.json")["Privacy Policy"][lang])}</a>
        <br />${i18n.otherSites("https://steamfreegamesmail.com", lang)}
      </footer>
    </main>
    <script src="/times.js" defer></script>
    <script>
      // The page is rebuilt when the site is, not the moment an offer ends, so swap a "yes" for
      // the "not right now" answer once its end has passed.
      var yes = document.querySelector("[data-until]");
      var after = document.querySelector("[data-after]");
      if (yes && after && new Date(yes.dataset.until) <= new Date()) {
        yes.hidden = true;
        after.hidden = false;
      }
    </script>
    <script src="/signup.js" defer></script>
  </body>
</html>
`;
}

// ---- The home page ------------------------------------------------------------------------

const i18n = require("./i18n");

// The home page's description names what's free now, so search results show it, and structured
// data tells search engines each game to keep is free (a $0 offer) until when. Free weekends are
// named but aren't offers: you don't keep the game. structuredData is "" when nothing is free to keep.
function homeHead(live, lang = "en") {
  const { ends } = site();
  const t = i18n.LANGS[lang];
  const keep = live.filter((g) => g.kind === "keep");
  const weekends = live.filter((g) => g.kind === "weekend");
  const until = keep.find((g) => g.endsAt)?.endsAt;
  const day = (ms) => (lang === "en" ? ends(ms).split(",")[0] : i18n.dayIn(lang, ms));
  const parts = [];
  if (keep.length) parts.push(t.keepNow(i18n.and(keep.map((g) => clean(g.title)), t.and), until ? day(until) : ""));
  if (weekends.length) parts.push(t.weekendNow(i18n.and(weekends.slice(0, 3).map((g) => clean(g.title)), t.and), weekends.length > 3 ? weekends.length - 3 : 0));
  const gap = ["zh", "ja"].includes(lang) ? "" : " "; // no spaces between sentences in Chinese and Japanese
  const description = parts.length ? [...parts, t.tail].join(gap) : t.defaultDescription;
  if (!keep.length) return { description, structuredData: "" };
  const data = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: t.listName,
    numberOfItems: keep.length,
    itemListElement: keep.map((g, i) => ({
      "@type": "ListItem",
      position: i + 1,
      item: {
        "@type": "VideoGame",
        name: clean(g.title),
        url: g.url,
        ...(g.image && { image: g.image }),
        gamePlatform: "PC",
        offers: {
          "@type": "Offer",
          price: "0.00",
          priceCurrency: "USD",
          url: g.url,
          availability: "https://schema.org/InStock",
          validFrom: `${g.firstSeen}T00:00:00Z`,
          ...(g.endsAt && { validThrough: new Date(g.endsAt).toISOString() }),
        },
      },
    })),
  };
  return { description, structuredData: JSON.stringify(data).replace(/</g, "\\u003c") };
}

// On the home page: the games free most often, linking to their pages, so search engines reach
// them from there. The same panel as "Latest free games" (site.js), so no new CSS classes.
const TOP = 8;
function repeatLinks(games, lang = "en") {
  const { esc } = site();
  const t = i18n.LANGS[lang];
  // "2 giveaways and 3 free weekends" in the page's language.
  const counts = (list) => i18n.and([count(list, "keep") && t.keeps(count(list, "keep")), count(list, "weekend") && t.weekends(count(list, "weekend"))].filter(Boolean), t.and);
  const top = [...gamePages(games).values()]
    .sort((a, b) => b.giveaways.length - a.giveaways.length || b.giveaways[0].firstSeen.localeCompare(a.giveaways[0].firstSeen))
    .slice(0, TOP);
  if (!top.length) return "";
  return `
          <div class="mt-6 w-full md:max-w-md">
            <h3 class="font-bold text-steam-ink">${esc(t.repeatsTitle)}</h3>
            <p class="text-sm text-steam-muted">${esc(t.repeatsText)}</p>
            <ul class="mt-3 divide-y divide-white/5 overflow-hidden rounded-xl border border-steam-panel bg-[#1d2c3d]">${top
              .map((p) => `
              <li><a href="${t.prefix}${p.path}" class="group flex items-center gap-4 px-3 py-2.5 transition-colors hover:bg-[#233649]">
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-semibold text-steam-ink transition-colors group-hover:text-steam-link">${esc(clean(p.title))}</span>
                  <span class="block truncate text-sm text-steam-muted">${esc(counts(p.giveaways))}</span>
                </span>
              </a></li>`)
              .join("")}
            </ul>
          </div>`;
}

module.exports = { gamePages, updateInfo, readInfo, render, slugify, clean, homeHead, repeatLinks, INFO_FILE };
