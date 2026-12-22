const axios = require("axios");

const STORE = "https://store.steampowered.com";
const COUNTRY = "us";

const client = axios.create({
  timeout: 20000,
  headers: {
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept-Language": "en-US,en;q=0.9",
  },
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function formatPrice(cents, currency) {
  if (typeof cents !== "number") return "";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD" }).format(cents / 100);
}

function formatDeadline(unixSeconds) {
  if (!unixSeconds) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(unixSeconds * 1000));
}

// Steam embeds store item metadata as GStoreItemData.AddStoreItemDataSet({...}) script calls.
// Brace counting has to be string-aware because the payload contains escaped HTML.
function readBalancedObject(text, start) {
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

function extractItemDataSets(html) {
  const sets = [];
  const marker = /GStoreItemData\.AddStoreItemDataSet\(\s*/g;
  let match;

  while ((match = marker.exec(html))) {
    const json = readBalancedObject(html, html.indexOf("{", match.index + match[0].length));
    if (!json) continue;
    try {
      sets.push(JSON.parse(json));
    } catch {
      // A single malformed block should not take down the whole run.
    }
  }
  return sets;
}

// Steam's CDN serves every app's header at this path, used when the API has none.
const headerImageUrl = (appId) => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;

async function fetchAppDetails(appId, filters = "basic,price_overview") {
  try {
    const { data } = await client.get(`${STORE}/api/appdetails`, {
      params: { appids: appId, cc: COUNTRY, l: "english", filters },
    });
    const entry = data?.[appId];
    return entry?.success ? entry.data : null;
  } catch {
    return null;
  }
}

async function fetchSpecialsDeadlines() {
  try {
    const { data } = await client.get(`${STORE}/api/featuredcategories`, {
      params: { cc: COUNTRY, l: "english" },
    });
    const deadlines = new Map();
    for (const item of data?.specials?.items || []) {
      if (item.discount_expiration) deadlines.set(String(item.id), item.discount_expiration);
    }
    return deadlines;
  } catch {
    return new Map();
  }
}

// When an offer ends, from its store page, in unix seconds. Some pages embed it as a timestamp
// (HTML-escaped JSON), others only write it as text. A time that has passed is ignored: Steam still has
// the offer, and a game that looks expired would be dropped from the emails.
function readStorePageDeadline(html, now = Date.now()) {
  const match = String(html).match(/discount_end_date(?:&quot;|"):(\d{9,})/);
  const ms = match ? Number(match[1]) * 1000 : readKeepDeadline(html, now);
  return ms && ms > now ? ms / 1000 : undefined;
}

async function fetchStorePageDeadline(appId) {
  try {
    const { data: html } = await client.get(`${STORE}/app/${appId}/`, {
      params: { cc: COUNTRY, l: "english" },
      headers: { Cookie: "birthtime=0; wants_mature_content=1; lastagecheckage=1-0-1970" },
    });
    return readStorePageDeadline(html);
  } catch {
    return undefined;
  }
}

// Games discounted to 100% off. You claim them and keep them permanently.
async function fetchFreeToKeep() {
  const { data } = await client.get(`${STORE}/search/results/`, {
    params: {
      query: "",
      start: 0,
      count: 100,
      maxprice: "free",
      specials: 1,
      cc: COUNTRY,
      l: "english",
      infinite: 1,
      json: 1,
      category1: 998, // games only, no DLC or soundtracks
    },
  });

  const appIds = [
    ...new Set([...String(data?.results_html || "").matchAll(/data-ds-appid="(\d+)"/g)].map((match) => match[1])),
  ];
  if (appIds.length === 0) return [];

  const deadlines = await fetchSpecialsDeadlines();
  const games = [];

  for (const appId of appIds) {
    const details = await fetchAppDetails(appId);
    await sleep(400);
    if (!details) continue;

    // A real giveaway has a price that is discounted 100%. Permanently free-to-play games have no
    // price_overview at all. Don't use is_free or final === 0 here: during some 100% promotions Steam
    // sets is_free to true and reports a non-zero `final` (e.g. 149) while showing "Free".
    const price = details.price_overview;
    if (details.type !== "game" || !price || !price.initial || price.discount_percent !== 100) continue;

    // featuredcategories only covers featured specials, so fall back to the store page.
    const endsAtSeconds = deadlines.get(appId) || (await fetchStorePageDeadline(appId));
    const deadline = formatDeadline(endsAtSeconds);
    games.push({
      kind: "keep",
      appId,
      title: details.name,
      image: details.header_image || headerImageUrl(appId),
      description: details.short_description || "",
      url: `${STORE}/app/${appId}/`,
      price: formatPrice(price.initial, price.currency),
      note: deadline ? `Free to keep until ${deadline} UTC` : "Free to keep for a limited time",
      endsAt: endsAtSeconds ? endsAtSeconds * 1000 : null, // ms, used to spot offers that end before the digest
    });
  }

  return games;
}

// When an offer ends, from the store page's "Free to keep when you get it before Dec 25 @ 10:00am", in
// ms, or null. Steam writes it in Pacific time for visitors it doesn't know, and leaves out this year.
function readKeepDeadline(html, now = Date.now()) {
  const text = String(html).replace(/(when you get it before\s+)(\d{1,2}) ([A-Z][a-z]{2})\b/, "$1$3 $2"); // "25 Dec" in some countries
  const m = text.match(/when you get it before\s+([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))? @ (\d{1,2}):(\d{2})(am|pm)/);
  if (!m) return null;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].indexOf(m[1]);
  if (month < 0) return null;
  const at = (year) => {
    const asUtc = Date.UTC(year, month, Number(m[2]), (Number(m[4]) % 12) + (m[6] === "pm" ? 12 : 0), Number(m[5]));
    const hour = (ms) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }).format(ms));
    const offset = [7, 8].find((h) => hour(asUtc + h * 3600000) === new Date(asUtc).getUTCHours()) ?? 8;
    return asUtc + offset * 3600000;
  };
  if (m[3]) return at(Number(m[3]));
  const thisYear = at(new Date(now).getUTCFullYear());
  return thisYear < now - 30 * 24 * 3600000 ? at(new Date(now).getUTCFullYear() + 1) : thisYear;
}

// Paid add-ons discounted to 100% off, for the website's "Free extras" (extras.js). Steam also has
// thousands that are always free; those have no price, so they aren't in this search. Returns null if
// Steam didn't answer properly, which isn't the same as there being none.
const ADULT = [3, 4]; // Steam's content descriptors for adult-only and frequent sexual content
const MAX_ADDONS = 40;
async function fetchFreeAddons() {
  const { data } = await client.get(`${STORE}/search/results/`, {
    params: { query: "", start: 0, count: 100, maxprice: "free", specials: 1, cc: COUNTRY, l: "english", infinite: 1, json: 1, category1: 21 },
  });
  if (typeof data?.results_html !== "string" || typeof data.total_count !== "number") return null;
  const appIds = [...new Set([...data.results_html.matchAll(/data-ds-appid="(\d+)"/g)].map((match) => match[1]))].slice(0, MAX_ADDONS);
  const addons = [];
  for (const appId of appIds) {
    const details = await fetchAppDetails(appId, "basic,price_overview,content_descriptors");
    await sleep(400);
    if (!details) return null; // better the last list than one with gaps
    const price = details.price_overview;
    if (details.type !== "dlc" || !price?.initial || price.discount_percent !== 100) continue;
    if (details.content_descriptors?.ids?.some((id) => ADULT.includes(id))) continue;
    const endsAtSeconds = await fetchStorePageDeadline(appId);
    addons.push({ appId, details, price: formatPrice(price.initial, price.currency), endsAt: endsAtSeconds ? endsAtSeconds * 1000 : null });
  }
  return addons;
}

// Temporary play-for-free promotions. The store price does not change, so these
// only surface through the free_weekend flag on the storefront payload.
async function fetchFreeWeekends() {
  const { data: html } = await client.get(`${STORE}/`, {
    params: { cc: COUNTRY, l: "english" },
    headers: { Cookie: "birthtime=0; wants_mature_content=1; lastagecheckage=1-0-1970" },
  });

  const byAppId = new Map();

  for (const set of extractItemDataSets(html)) {
    for (const [appId, app] of Object.entries(set.rgApps || {})) {
      if (!app?.free_weekend || byAppId.has(appId)) continue;
      byAppId.set(appId, {
        kind: "weekend",
        appId,
        title: app.name,
        image: "",
        url: `${STORE}/app/${appId}/`,
        price: "",
        note: app.free_weekend_status || "Free to play this weekend",
      });
    }
  }

  // The storefront payload has no header image for free-weekend apps, so look it up.
  const games = [...byAppId.values()];
  for (const game of games) {
    const details = await fetchAppDetails(game.appId);
    game.image = details?.header_image || headerImageUrl(game.appId);
    await sleep(400);
  }
  return games;
}

// Is this game's free weekend still on? Read from its own store page, because the front page only
// features some free weekends and changes which ones. Returns { live, endsAt } with endsAt in ms
// (null if the page doesn't say), or null if the page couldn't be read.
async function fetchFreeWeekendStatus(appId) {
  try {
    const { data: html } = await client.get(`${STORE}/app/${appId}/`, {
      params: { cc: COUNTRY, l: "english" },
      headers: { Cookie: "birthtime=0; wants_mature_content=1; lastagecheckage=1-0-1970" },
    });
    // Anything but the game's own page (an error page, the front page) says nothing either way.
    if (!String(html).includes("game_area_purchase")) return null;
    const live = html.includes(`game_area_purchase_section_free_${appId}"`);
    const end = html.match(/free_weekend(?:&quot;|"):\{[^{}]*?end_time(?:&quot;|"):(\d{9,})/);
    return { live, endsAt: live && end ? Number(end[1]) * 1000 : null };
  } catch {
    return null;
  }
}

// The free weekends to record in the history: the ones on the front page, plus recent ones that
// left it but are still on. Adds each one's end time. `found` itself isn't changed, so the emails
// aren't affected.
async function checkFreeWeekends(found, recent, fetchStatus = fetchFreeWeekendStatus) {
  const onFrontPage = new Set(found.map((g) => g.appId));
  const games = [];
  for (const game of [...found, ...recent.filter((g) => !onFrontPage.has(g.appId))]) {
    const status = await fetchStatus(game.appId);
    await sleep(400);
    if (onFrontPage.has(game.appId) || status?.live) games.push({ ...game, endsAt: status?.endsAt || game.endsAt });
  }
  return games;
}

module.exports = { fetchFreeAddons, readKeepDeadline, readStorePageDeadline, fetchStorePageDeadline, fetchFreeToKeep, fetchFreeWeekends, checkFreeWeekends, fetchAppDetails, formatPrice };
