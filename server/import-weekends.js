// Fills data/past-weekends.json with Steam free weekends from before our own checks began
// (Nov 13, 2026). Steam has no list of them, but they're announced in each game's news: by Valve
// ("Free Weekend - Arma 3") until about 2020, and by the developers. This reads the news of the
// most-owned games, so it finds many of them, not all. The date is the day of the announcement.
// Run by hand, once; the checks and the website don't use it. Takes about half an hour.
// Usage: node server/import-weekends.js [pages of 1000 games, default 4]
const fs = require("fs");
const path = require("path");
const axios = require("axios");

const OUT = path.join(__dirname, "..", "data", "past-weekends.json");
const OUR_CHECKS_BEGAN = "2026-11-13"; // from here on, data/history.json has them
const SAME_WEEKEND_DAYS = 12; // posts this close together are about the same one
const VALVE = ["steam_announce", "steam_release", "steam_updates", "steam_press"];
const FEEDS = [...VALVE, "steam_community_announcements"];

const FREE_WEEKEND = /free[- ]?(to[- ]play |play )?weekend|play (\S+ ){0,5}(for )?free (this|all|until|through|from) |free to play (this|all) weekend/i;
// Other platforms, posts after the event, and weekends with something else for free.
const NOT_ONE =
  /xbox|playstation|\bps[45]\b|\bpsn\b|switch|epic games|stadia|console|thank|recap|results|winner|over\b|ended|extended|patch|hotfix|update notes|changelog|dlc|skin|hero|champion|key|giveaway|free forever|double|early access is/i;

// Checked by hand: posts about a different game's free weekend, a test session, a single character
// and so on. "<app ID> <date>".
const SKIP = new Set([
  "48700 2013-12-05", // Mount & Blade: Warband
  "35700 2014-10-16", // Trine Enchanted Edition
  "219640 2017-06-08", // Chivalry: Medieval Warfare
  "222880 2017-10-10", // Insurgency
  "681280 2017-10-24", // Descenders
  "383980 2017-12-01", // Rivals of Aether
  "341940 2018-11-28", // Hatred
  "222880 2018-12-08", // Insurgency
  "447820 2018-12-08", // Day of Infamy
  "24010 2019-06-13", // Train Simulator Classic
  "222880 2019-06-19", // Insurgency
  "447820 2019-06-19", // Day of Infamy
  "242860 2019-09-26", // Verdun
  "8980 2020-08-06", // Borderlands Game of the Year
  "49520 2020-08-06", // Borderlands 2
  "824270 2022-10-15", // KovaaK's
  "775500 2023-01-26", // SCARLET NEXUS
  "824270 2023-06-09", // KovaaK's
  "527230 2023-09-01", // For The King
  "774861 2023-09-15", // Project Winter
  "204450 2024-02-23", // Call of Juarez: Gunslinger
  "239140 2024-02-23", // Dying Light
  "228200 2024-05-09", // Company of Heroes
  "231430 2024-05-09", // Company of Heroes 2
  "1771300 2024-08-29", // Kingdom Come: Deliverance II
  "242860 2024-11-14", // Verdun
  "895400 2025-04-18", // Deadside
  "613100 2025-05-17", // House Flipper
  "534380 2025-08-22", // Dying Light 2 Stay Human: Reloaded Edition
  "1016920 2025-08-29", // Unrailed!
  "379430 2025-11-07", // Kingdom Come: Deliverance
  "848450 2026-04-01", // Subnautica: Below Zero
  "1029690 2026-06-19", // Sniper Elite 5
  "49520 2026-09-10", // Borderlands 2
  "397540 2026-09-10", // Borderlands 3
  "729040 2026-09-10", // Borderlands Game of the Year Enhanced
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);

async function get(url, params, tries = 5) {
  try {
    return (await axios.get(url, { params, timeout: 30000 })).data;
  } catch (error) {
    const status = error.response?.status;
    if (tries <= 1 || status === 404 || status === 400) throw error;
    await sleep(status === 429 || status === 403 ? 65000 : 3000);
    return get(url, params, tries - 1);
  }
}

async function main() {
  const apps = new Map();
  for (let page = 0; page < Number(process.argv[2] || 4); page++) {
    const data = await get("https://steamspy.com/api.php", { request: "all", page });
    for (const a of Object.values(data)) apps.set(String(a.appid), { name: a.name, free: a.initialprice === "0" });
    await sleep(2000);
  }
  console.log(`${apps.size} games to read`);

  const found = [];
  let failed = 0;
  let done = 0;
  for (const [appId, app] of apps) {
    if (++done % 500 === 0) console.log(`... ${done} read, ${found.length} found`);
    try {
      const data = await get("https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/", { appid: appId, count: 1000, maxlength: 1, feeds: FEEDS.join(",") });
      const posts = (data.appnews?.newsitems || [])
        .filter((p) => FREE_WEEKEND.test(p.title) && !NOT_ONE.test(p.title))
        // Games that are free-to-play now: only Valve's own posts, from when they still had a price.
        .filter((p) => !app.free || VALVE.includes(p.feedname))
        .filter((p) => day(p.date) < OUR_CHECKS_BEGAN)
        .sort((a, b) => a.date - b.date);
      let last = -Infinity;
      for (const p of posts) {
        if (p.date - last > SAME_WEEKEND_DAYS * 86400) found.push({ appId, name: app.name, date: day(p.date), post: p.title, feed: p.feedname });
        last = p.date;
      }
    } catch {
      failed++;
    }
    await sleep(200);
  }
  console.log(`${found.length} free weekends, ${failed} games couldn't be read`);

  const details = new Map();
  for (const appId of new Set(found.map((f) => f.appId))) {
    const data = await get("https://store.steampowered.com/api/appdetails", { appids: appId, cc: "us", l: "english", filters: "basic" }).catch(() => null);
    details.set(appId, data?.[appId]?.success ? data[appId].data : null);
    await sleep(1700);
  }

  const past = found
    .filter((f) => !SKIP.has(`${f.appId} ${f.date}`))
    .filter((f) => !details.get(f.appId) || details.get(f.appId).type === "game")
    .map((f) => {
      console.log(`${f.date} | ${f.name} | ${f.post} | ${f.feed}`);
      return {
        kind: "weekend",
        appId: f.appId,
        title: details.get(f.appId)?.name || f.name,
        image: details.get(f.appId)?.header_image || "",
        url: `https://store.steampowered.com/app/${f.appId}/`,
        firstSeen: f.date,
        lastSeen: f.date,
      };
    })
    .sort((a, b) => b.firstSeen.localeCompare(a.firstSeen) || a.title.localeCompare(b.title));
  fs.writeFileSync(OUT, `${JSON.stringify(past, null, 2)}\n`);
  const years = {};
  for (const p of past) years[p.firstSeen.slice(0, 4)] = (years[p.firstSeen.slice(0, 4)] || 0) + 1;
  console.log(`${past.length} saved`, years);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
