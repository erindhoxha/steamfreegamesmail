// Checks when the demo roundup goes out by itself (server/next-fest.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { NEXT_FESTS, roundupToday, upcoming, needsDates } = require("../server/next-fest");

const at = (iso) => Date.parse(iso);
const fests = [{ start: "2027-06-14", end: "2027-06-21" }];

test("the roundup goes out on a fest's second day (Berlin time), and no other day", () => {
  assert.equal(roundupToday(at("2027-06-14T16:23:00Z"), fests), null); // day one
  assert.deepEqual(roundupToday(at("2027-06-15T16:23:00Z"), fests), fests[0]); // day two
  assert.equal(roundupToday(at("2027-06-16T16:23:00Z"), fests), null);
  assert.deepEqual(roundupToday(at("2027-06-14T22:30:00Z"), fests), fests[0]); // already the 15th in Berlin
});

test("a reminder to add dates only when none are left, on the 1st of the month", () => {
  assert.equal(upcoming(at("2027-06-21T12:00:00Z"), fests).length, 1);
  assert.equal(needsDates(at("2027-07-01T16:23:00Z"), fests), true);
  assert.equal(needsDates(at("2027-07-02T16:23:00Z"), fests), false);
  assert.equal(needsDates(at("2027-05-01T16:23:00Z"), fests), false);
});

test("the listed fests are in order and well formed", () => {
  for (const f of NEXT_FESTS) assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(f.start) && /^\d{4}-\d{2}-\d{2}$/.test(f.end) && f.start < f.end, JSON.stringify(f));
});
