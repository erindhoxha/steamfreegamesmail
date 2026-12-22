// Free extras on the website: add-ons for games that are free for a limited time. They're never
// emailed and aren't in the list of past free games. Kept in data/extras.json:
//   - paid add-ons that are 100% off, found by check-free-games.js every 30 minutes (auto: true).
//     They go away when the offer ends.
//   - ones added by hand, for special packs that never had a price. They go away when Steam no longer
//     has them for free, or after MAX_DAYS, because Steam gives no end date for these.
// Usage (from the repo root), or the "Free extras" workflow on GitHub:
//   node server/extras.js add <appId>       the number in the store link
//   node server/extras.js remove <appId>    also hides one that was found automatically
const fs = require("fs");
const path = require("path");
const { fetchAppDetails } = require("./steam");

const FILE = path.join(__dirname, "..", "data", "extras.json");
const MAX_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const readExtras = () => (fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : []);
const writeExtras = (extras) => fs.writeFileSync(FILE, `${JSON.stringify(extras, null, 2)}\n`);

const toExtra = (appId, details, now) => ({
  appId,
  title: details.name.trim(),
  game: (details.fullgame?.name || "").trim(),
  image: details.header_image || "",
  url: `https://store.steampowered.com/app/${appId}/`,
  addedAt: new Date(now).toISOString(),
});

// Throws if it doesn't belong in the section.
function checkedExtra(appId, details, now) {
  if (!details) throw new Error(`Steam has no app ${appId}, or didn't answer`);
  if (details.type !== "dlc") throw new Error(`${details.name} is a ${details.type}, not an add-on. For games, use add-game.js.`);
  if (!details.is_free) throw new Error(`${details.name} isn't free on Steam right now`);
  return toExtra(appId, details, now);
}

// The list after a check. addons: what fetchFreeAddons found, or null if Steam didn't answer: then
// the list stays as it was, and so does one added by hand whose own page didn't load.
async function refreshExtras(extras, addons, now, fetchDetails = fetchAppDetails) {
  const before = new Map(extras.map((e) => [e.appId, e]));
  const auto = addons
    ? addons.map(({ appId, details, price, endsAt }) => {
        const old = before.get(appId);
        return {
          ...toExtra(appId, details, now),
          price,
          endsAt: endsAt || old?.endsAt || null,
          ...(old && { addedAt: old.addedAt }),
          ...(old?.hidden && { hidden: true }),
          auto: true,
        };
      })
    : extras.filter((e) => e.auto);
  const found = new Set(auto.map((e) => e.appId));
  const byHand = [];
  for (const extra of extras.filter((e) => !e.auto && !found.has(e.appId))) {
    if (now - Date.parse(extra.addedAt) > MAX_DAYS * DAY_MS) continue;
    const details = await fetchDetails(extra.appId).catch(() => null);
    if (!details || details.is_free) byHand.push(extra);
  }
  return [...auto, ...byHand];
}

// For the website: without hidden and ended ones, the first to end first.
const shownExtras = (extras, now) =>
  extras
    .filter((e) => !e.hidden && (!e.endsAt || e.endsAt > now))
    .sort((a, b) => (a.endsAt || Infinity) - (b.endsAt || Infinity) || a.title.localeCompare(b.title));

async function main() {
  const [action, appId] = process.argv.slice(2);
  if (!["add", "remove"].includes(action) || !/^\d+$/.test(appId || "")) throw new Error("usage: node server/extras.js <add|remove> <appId>");
  const extras = readExtras();
  const old = extras.find((e) => e.appId === appId);
  const others = extras.filter((e) => e.appId !== appId);
  if (action === "add") {
    const { hidden, ...shown } = old || checkedExtra(appId, await fetchAppDetails(appId), Date.now());
    writeExtras([...others, shown]);
    console.log(`added: ${shown.title}`);
  } else {
    if (!old) throw new Error(`${appId} isn't in the list`);
    // Kept but hidden, or the next check would add it again.
    writeExtras(old.auto ? [...others, { ...old, hidden: true }] : others);
    console.log(`removed: ${old.title}`);
  }
  require("./site").buildSite();
}

module.exports = { readExtras, writeExtras, checkedExtra, refreshExtras, shownExtras };

if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
