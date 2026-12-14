// Fills data/past.json with Steam giveaways from before our own checks began (Nov 13, 2026),
// from IsThereAnyDeal's giveaway archive: https://docs.isthereanydeal.com (their terms ask for a
// link, which is on the list page). Each one is looked up on Steam, to leave out DLC and to get
// the name and picture. Run by hand, once; the checks don't use it. Takes about 12 minutes,
// because Steam allows roughly 200 lookups every 5 minutes.
// Needs ITAD_API_KEY in .env. Usage: node server/import-past.js
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const axios = require("axios");

const OUT = path.join(__dirname, "..", "data", "past.json");
const OUR_CHECKS_BEGAN = "2026-11-13"; // from here on, data/history.json has them
const REPEAT_DAYS = 14; // the same game listed twice this close together is one giveaway
const STEAM_PAUSE_MS = 1700;

// Archive entries longer than this have a wrong or missing end date, so only the start date is kept.
const MAX_DAYS = 35;

// Listed as giveaways, but not a paid game that was free to keep: starter packs, and games that
// were free-to-play anyway (some about to become paid).
const SKIP = new Set([
  "1088740", // EVE Online: Invasion Starter Pack
  "2089570", // The Cycle: Frontier, Fortuna Survivor
  "2398520", // Classic Marathon Infinity
  "2593450", // Furi Demake
  "1993830", // ROTA: Bend Gravity
  "3184160", // Spellchanted
]);
const FREE_TO_PLAY = /free[- ]to[- ]play/i; // in the archive's note

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const unescape = (s) => s.replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const day = (iso) => new Date(iso).toISOString().slice(0, 10);

async function retry(fn, tries = 5) {
  try {
    return await fn();
  } catch (error) {
    const status = error.response?.status;
    if (tries <= 1 || (status && status < 500 && status !== 429 && status !== 403)) throw error;
    await sleep(status === 429 || status === 403 ? 65000 : 3000);
    return retry(fn, tries - 1);
  }
}

async function archive() {
  const all = [];
  for (let offset = 0; ; offset += 50) {
    const { data } = await retry(() =>
      axios.get("https://api.isthereanydeal.com/giveaways/v1", {
        params: { expired: true, limit: 50, offset, sort: "-publish" },
        headers: { "ITAD-API-Key": process.env.ITAD_API_KEY },
        timeout: 20000,
      }),
    );
    all.push(...data);
    if (data.length < 50) return all;
    await sleep(350);
  }
}

async function steamApp(appId) {
  const { data } = await retry(() =>
    axios.get("https://store.steampowered.com/api/appdetails", {
      params: { appids: appId, cc: "us", l: "english", filters: "basic" },
      timeout: 20000,
    }),
  );
  await sleep(STEAM_PAUSE_MS);
  return data?.[appId]?.success ? data[appId].data : null;
}

async function main() {
  if (!process.env.ITAD_API_KEY) throw new Error("ITAD_API_KEY missing from .env");
  const found = (await archive())
    .map((g) => ({ ...g, appId: (g.url || "").match(/store\.steampowered\.com\/app\/(\d+)/)?.[1] }))
    .filter((g) => g.appId && g.expiry && day(g.publish) < OUR_CHECKS_BEGAN)
    .filter((g) => !g.games.length || g.games.some((x) => x.type !== "dlc"))
    .filter((g) => !/requires? ownership/i.test(g.note || "") && !FREE_TO_PLAY.test(g.note || ""))
    .sort((a, b) => a.publish.localeCompare(b.publish));

  const past = [];
  for (const g of found) {
    if (SKIP.has(g.appId)) continue;
    const from = day(g.publish);
    const until = day(g.expiry);
    const repeat = past.find((p) => p.appId === g.appId && Date.parse(from) - Date.parse(p.lastSeen) < REPEAT_DAYS * 864e5);
    if (repeat) {
      if (until > repeat.lastSeen) repeat.lastSeen = until;
      continue;
    }
    const app = await steamApp(g.appId);
    if (app && app.type !== "game") {
      console.log(`left out (${app.type}): ${app.name}`);
      continue;
    }
    const days = Math.round((Date.parse(until) - Date.parse(from)) / 864e5);
    if (!app || app.is_free || days > MAX_DAYS) {
      console.log(`check: ${g.appId} ${from} ${days}d ${app ? (app.is_free ? "free-to-play now" : "") : "not on Steam any more"} | ${g.title} | ${(g.note || "").slice(0, 120)}`);
    }
    past.push({
      kind: "keep",
      appId: g.appId,
      title: unescape(app?.name || g.games[0]?.title || g.title.replace(/\s*-*\s*free (on|from) steam.*$/i, "")),
      image: app?.header_image || "",
      url: `https://store.steampowered.com/app/${g.appId}/`,
      firstSeen: from,
      lastSeen: days > MAX_DAYS ? from : until,
    });
  }
  past.sort((a, b) => b.firstSeen.localeCompare(a.firstSeen) || a.title.localeCompare(b.title));
  fs.writeFileSync(OUT, `${JSON.stringify(past, null, 2)}\n`);
  const years = {};
  for (const p of past) years[p.firstSeen.slice(0, 4)] = (years[p.firstSeen.slice(0, 4)] || 0) + 1;
  console.log(`${past.length} games`, years);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
