// Steam Next Fest dates, so the demo roundup (demo-roundup.js) goes out by itself once per fest:
// on its second day, when the demos are up, or on a later day of the fest if that day's check
// didn't run (GitHub's schedule and cron-job.org both start it; each check is safe to repeat). Valve announces them months ahead on the Steamworks
// "Upcoming events" page: https://partner.steamgames.com/doc/marketing/upcoming_events
// Add each new one here. When none is left to come, the daily check emails a reminder on the
// 1st of each month.

const NEXT_FESTS = [
  { start: "2027-06-14", end: "2027-06-21" }, // June 2027 (February 2027's was cancelled)
];

const TIMEZONE = "Europe/Berlin";
const dayOf = (now) => new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

// The fest on now, from its second day to its last, if any: the days the roundup may go out.
const roundupToday = (now = Date.now(), fests = NEXT_FESTS) => fests.find((f) => addDays(f.start, 1) <= dayOf(now) && dayOf(now) <= f.end) || null;
// The Mailjet title of a fest's roundup: demo-roundup.js finds it to send only one per fest.
const festTitle = (fest) => `Steam Next Fest ${fest.start}`;
// Fests that haven't ended yet.
const upcoming = (now = Date.now(), fests = NEXT_FESTS) => fests.filter((f) => f.end >= dayOf(now));
// Whether to remind you to add dates: none to come, and it's the 1st of the month.
const needsDates = (now = Date.now(), fests = NEXT_FESTS) => upcoming(now, fests).length === 0 && dayOf(now).endsWith("-01");

module.exports = { NEXT_FESTS, roundupToday, festTitle, upcoming, needsDates };
