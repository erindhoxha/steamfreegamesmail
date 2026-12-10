// Queues a Steam game for the next email by hand, for free games the checker can't see: a paid
// game made permanently free (no discount, so it isn't a giveaway to the checker), or one whose
// draft was never sent. Also adds it to the history, so it shows on the site.
// Usage (from the repo root):
//   node server/add-game.js <appId> <keep|weekend> [--price "$12.99"] [--note "..."]
//   keep:    free to keep (a giveaway, or now free forever). --price is the old price, for games
//            that no longer have one on Steam.
//   weekend: free to play for a limited time.
// Then make the draft: FORCE_SEND=true node server/draft-digest.js (the "Add a Steam game by
// hand" workflow does both).
const { fetchAppDetails, formatPrice } = require("./steam");
const { readState, writeState, gameKey } = require("./state");
const { readHistory, writeHistory, recordFound } = require("./history");
const { buildSite } = require("./site");

function option(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] || "" : "";
}

async function main() {
  const [appId, kind] = process.argv.slice(2);
  if (!/^\d+$/.test(appId || "") || !["keep", "weekend"].includes(kind)) {
    throw new Error('usage: node server/add-game.js <appId> <keep|weekend> [--price "$12.99"] [--note "..."]');
  }
  const details = await fetchAppDetails(appId);
  if (!details) throw new Error(`Steam has no app ${appId}`);

  const steamPrice = details.price_overview ? formatPrice(details.price_overview.initial, details.price_overview.currency) : "";
  const game = {
    kind,
    appId,
    title: details.name,
    image: details.header_image || "",
    description: details.short_description || "",
    url: `https://store.steampowered.com/app/${appId}/`,
    price: kind === "keep" ? option("--price") || steamPrice : "",
    note: option("--note") || (kind === "keep" ? "Free to keep" : "Free to play for a limited time"),
    endsAt: null,
  };

  const now = Date.now();
  const state = readState();
  delete state.seen[gameKey(game)]; // so a game drafted before (but never sent) can go again
  state.pending = state.pending.filter((g) => gameKey(g) !== gameKey(game));
  state.pending.push({ ...game, foundAt: new Date(now).toISOString() });
  writeState(state);

  const history = readHistory();
  recordFound(history, [game], now);
  writeHistory(history);
  buildSite(now);

  console.log(`queued ${kind}: ${game.title}${game.price ? ` (${game.price})` : ""}, ${state.pending.length} in the queue`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
