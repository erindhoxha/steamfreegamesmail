// Run with: npm test. Checks the "Free extras" section (server/extras.js). No network is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkedExtra, refreshExtras, shownExtras } = require("../server/extras");
const { renderHome, renderList } = require("../server/site");

const NOW = Date.parse("2026-12-22T12:00:00Z");
const DAY = 86400000;
const pack = (name = "Some Game - <First> Pack") => ({ name, type: "dlc", is_free: true, fullgame: { name: "Some Game " }, header_image: "https://example.com/a.jpg" });
const addon = (appId, endsAt = null) => ({ appId, details: pack(`Some Game: Pack ${appId}`), price: "$5.99", endsAt });
const byHand = (appId, days) => ({ appId, title: appId, addedAt: new Date(NOW - days * DAY).toISOString() });
const noFetch = () => assert.fail("asked Steam");
const ids = (list) => list.map((e) => e.appId);

test("only free add-ons can be added by hand", () => {
  assert.equal(checkedExtra("5", pack(), NOW).game, "Some Game");
  assert.throws(() => checkedExtra("5", { ...pack(), type: "game" }, NOW), /not an add-on/);
  assert.throws(() => checkedExtra("5", { ...pack(), is_free: false }, NOW), /isn't free/);
  assert.throws(() => checkedExtra("5", null, NOW), /Steam has no app/);
});

test("one added by hand goes away when it's no longer free or after 30 days, but not when Steam is down", async () => {
  const answers = { 1: { is_free: true }, 2: { is_free: false }, 3: null, 4: { is_free: true } };
  const fetchDetails = async (id) => {
    if (id === "5") throw new Error("timeout");
    return answers[id];
  };
  const list = [byHand("1", 1), byHand("2", 1), byHand("3", 1), byHand("4", 31), byHand("5", 1)];
  assert.deepEqual(ids(await refreshExtras(list, [], NOW, fetchDetails)), ["1", "3", "5"]);
});

test("found ones come and go with the offer, stay when Steam is down, and stay hidden once removed", async () => {
  const first = await refreshExtras([], [addon("1", NOW + DAY), addon("2")], NOW, noFetch);
  assert.deepEqual(ids(first), ["1", "2"]);
  assert.deepEqual(await refreshExtras(first, null, NOW + 1, noFetch), first);
  const later = await refreshExtras([{ ...first[0], hidden: true }, first[1]], [addon("1"), addon("3")], NOW + 1, noFetch);
  assert.deepEqual(ids(later), ["1", "3"]);
  assert.equal(later[0].endsAt, NOW + DAY); // kept when a check can't read it
  assert.deepEqual(ids(shownExtras(later, NOW)), ["3"]);
});

test("the first to end is shown first, and ended ones aren't shown", async () => {
  const list = await refreshExtras([], [addon("1"), addon("2", NOW + 2 * DAY), addon("3", NOW + DAY), addon("4", NOW - 1)], NOW, noFetch);
  assert.deepEqual(ids(shownExtras(list, NOW)), ["3", "2", "1"]);
});

test("the home page shows three and links to the rest; the list page has them all, closed", async () => {
  const extras = await refreshExtras([], ["1", "2", "3", "4", "5"].map((id) => addon(id)), NOW, noFetch);
  const home = renderHome([], NOW, [], extras);
  assert.equal(home.match(/Needs Some Game/g).length, 3);
  assert.match(home, /href="\/free-games#extras"[^>]*>2 more free extras/);
  const game = { kind: "keep", title: "A Game", url: "#", firstSeen: "2026-12-01", lastSeen: "2026-12-02" };
  const list = renderList([game], NOW, undefined, extras);
  assert.equal(list.match(/Needs Some Game/g).length, 5);
  assert.match(list, /<details id="extras" class="[^"]*" style="[^"]*">/);
  assert.ok(!renderList([game], NOW, "2026", extras).includes("Free extras"));
});

test("no section when there are none, and names are escaped", () => {
  assert.ok(!renderHome([], NOW, []).includes("Free extras"));
  assert.match(renderHome([], NOW, [], [checkedExtra("5", pack(), NOW)]), />&lt;First&gt; Pack</);
});

test("the end date is read from the store page, in Pacific time", () => {
  const { readKeepDeadline } = require("../server/steam");
  const read = (text, now = NOW) => {
    const ms = readKeepDeadline(`<p>Free to keep when you get it before ${text}.\t\tSome limitations apply.</p>`, now);
    return ms && new Date(ms).toISOString();
  };
  assert.equal(read("Dec 25 @ 10:00am"), "2026-12-25T18:00:00.000Z");
  assert.equal(read("Jan 4, 2027 @ 10:00am"), "2027-01-04T18:00:00.000Z");
  assert.equal(read("25 Dec @ 10:00am"), "2026-12-25T18:00:00.000Z");
  assert.equal(read("4 Jan, 2027 @ 10:00am"), "2027-01-04T18:00:00.000Z");
  assert.equal(read("Jan 4 @ 12:30pm"), "2027-01-04T20:30:00.000Z");
  assert.equal(read("Jul 9 @ 10:00am", Date.parse("2027-07-01T00:00:00Z")), "2027-07-09T17:00:00.000Z");
  assert.equal(readKeepDeadline("<p>No offer</p>", NOW), null);
});

test("an offer's end is read as a timestamp or as text, and one that has passed is ignored", () => {
  const { readStorePageDeadline } = require("../server/steam");
  const text = (date) => `Free to keep when you get it before ${date}.`;
  assert.equal(readStorePageDeadline(text("Dec 25 @ 10:00am"), NOW) * 1000, Date.parse("2026-12-25T18:00:00Z"));
  assert.equal(readStorePageDeadline(`{&quot;discount_end_date&quot;:${NOW / 1000 + 60}}`, NOW), NOW / 1000 + 60);
  assert.equal(readStorePageDeadline(text("Dec 21 @ 10:00am"), NOW), undefined);
  assert.equal(readStorePageDeadline(`"discount_end_date":${NOW / 1000 - 60}`, NOW), undefined);
  assert.equal(readStorePageDeadline("", NOW), undefined);
});
