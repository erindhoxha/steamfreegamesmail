// Every free Steam game we've found, kept in data/history.json for the list page and the
// "Free on Steam right now" section of the site (server/site.js). state.json only remembers
// what was emailed, for 45 days, so it can't be used for this.
//
// One entry per promotion: { kind, appId, title, image, url, price, endsAt, firstSeen, lastSeen }.
// firstSeen/lastSeen are days (YYYY-MM-DD, UTC), so a game that stays free only changes the
// file once a day, not on every 30-minute check.
const fs = require("fs");
const path = require("path");

const HISTORY_FILE = path.join(__dirname, "..", "data", "history.json");

// A game found again within this many days of when it was last seen is the same promotion.
// Longer than that, it's a new one (free weekends come back months apart).
const SAME_PROMO_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

function readHistory() {
  try {
    return JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
  } catch {
    return [];
  }
}

function writeHistory(history) {
  history.sort((a, b) => b.firstSeen.localeCompare(a.firstSeen) || a.title.localeCompare(b.title));
  fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
  fs.writeFileSync(HISTORY_FILE, `${JSON.stringify(history, null, 2)}\n`);
}

// Free weekends seen recently enough to still be on: the ones to check on their own store page.
function recentWeekends(history, now) {
  const recent = dayOf(now - SAME_PROMO_DAYS * DAY_MS);
  return history.filter((h) => h.kind === "weekend" && h.lastSeen >= recent && (!h.endsAt || h.endsAt > now));
}

// Adds new finds and moves lastSeen forward for games that are still free.
function recordFound(history, found, now) {
  const today = dayOf(now);
  const recent = dayOf(now - SAME_PROMO_DAYS * DAY_MS);
  let added = 0;
  for (const game of found) {
    const entry = history.find((h) => h.kind === game.kind && h.appId === game.appId && h.lastSeen >= recent);
    if (entry) {
      entry.lastSeen = today;
      if (game.endsAt) entry.endsAt = game.endsAt;
      continue;
    }
    history.push({
      kind: game.kind,
      appId: game.appId,
      title: game.title,
      image: game.image || "",
      url: game.url,
      price: game.price || "",
      endsAt: game.endsAt || null,
      firstSeen: today,
      lastSeen: today,
    });
    added++;
  }
  return added;
}

module.exports = { readHistory, writeHistory, recentWeekends, recordFound, dayOf };
