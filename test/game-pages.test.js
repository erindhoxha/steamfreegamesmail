// Run with: npm test. Checks the pages for games that were free on Steam more than once
// (server/game-pages.js) and how the lists link to them. No network is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const { gamePages, render, slugify } = require("../server/game-pages");
const { renderList } = require("../server/site");

const offer = (kind, firstSeen, lastSeen, more = {}) => ({
  kind, appId: "100", title: "Squad 44", image: "", url: "https://store.steampowered.com/app/100/", price: null, endsAt: null,
  firstSeen, lastSeen, ...more,
});
const GAMES = [
  offer("weekend", "2026-10-03", "2026-10-05"),
  offer("keep", "2025-07-22", "2025-07-24", { price: "$19.99" }),
  offer("weekend", "2024-12-12", "2024-12-15"),
  { ...offer("keep", "2026-06-01", "2026-06-02"), appId: "200", title: "Only Once" },
  { ...offer("demo", "2026-06-01", "2026-06-02"), appId: "300", title: "Demo" },
  { ...offer("demo", "2026-07-01", "2026-07-02"), appId: "300", title: "Demo" },
];
const at = (day) => new Date(`${day}T12:00:00Z`).getTime();

test("makes readable page addresses", () => {
  assert.equal(slugify("Tom Clancy's Ghost Recon® Wildlands"), "tom-clancys-ghost-recon-wildlands");
  assert.equal(slugify("Sonic & All-Stars Racing"), "sonic-and-all-stars-racing");
});

test("only games free more than once get a page, and demos don't count", () => {
  const pages = gamePages(GAMES);
  assert.deepEqual([...pages.keys()], ["100"]);
  assert.equal(pages.get("100").path, "/game/squad-44");
});

test("answers whether it's free now, and which kind", () => {
  const pages = gamePages(GAMES);
  const page = (now) => render(pages.get("100"), pages, at(now), {}, ["2024", "2025", "2026"]);
  const past = page("2027-01-01");
  assert.match(past, /Not right now.<\/strong> Squad 44 has had 1 giveaway and 2 free weekends on Steam. The last, a free weekend, was Oct 3 – Oct 5, 2026./);
  assert.match(past, /<title>Is Squad 44 Free on Steam\? 1 Giveaway and 2 Free Weekends<\/title>/);
  assert.match(past, /"@type":"BreadcrumbList"/);
  assert.match(page("2026-10-05"), /Yes, you can play it for free right now<\/strong>, in a free weekend. It's free to play, not to keep/);
});

test("lists link past offers to the game's page, and live ones to Steam", () => {
  const html = renderList(GAMES, at("2026-10-05"), "2025");
  assert.match(html, /href="\/game\/squad-44"/);
  const live = renderList(GAMES, at("2026-10-05"), "2026");
  assert.match(live, /href="https:\/\/store\.steampowered\.com\/app\/100\/" target="_blank"/);
});

test("the home page names what's free now, with a $0 offer only for games to keep", () => {
  const { homeHead } = require("../server/game-pages");
  const keep = offer("keep", "2027-01-01", "2027-01-02", { title: "Vampire Party", endsAt: Date.parse("2027-01-03T18:00:00Z") });
  const weekend = offer("weekend", "2027-01-01", "2027-01-02");
  const head = homeHead([keep, weekend]);
  assert.equal(head.description, "Free to keep on Steam right now: Vampire Party, until Jan 3. Free to play this weekend: Squad 44. Get an email when a paid Steam game is free to keep.");
  const data = JSON.parse(head.structuredData);
  assert.equal(data.itemListElement.length, 1);
  assert.equal(data.itemListElement[0].item.offers.validThrough, "2027-01-03T18:00:00.000Z");
  assert.equal(homeHead([weekend]).structuredData, "");
});
