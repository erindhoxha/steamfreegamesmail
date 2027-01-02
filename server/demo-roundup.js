// Demo roundup: a few free demos in one email. It goes out by itself on the second day of each
// Steam Next Fest listed in next-fest.js (the workflow checks daily), or run it by hand at another
// time, like the holidays. Like the digest it makes a Mailjet draft,
// sends a test copy, then sends it to the list right away (AUTO_SEND=off: it stays a draft), and
// it doesn't touch the daily queue. A `once` sponsor shows in it
// but isn't marked used, so the next digest still has it.
//
//   node server/demo-roundup.js                    top 3 demos from Steam's list
//   DEMO_COUNT=6 node server/demo-roundup.js       how many demos
//   DEMO_OCCASION=holidays node server/demo-roundup.js  subject and intro (next-fest by default)
//   DEMO_APPIDS=123,456 node server/demo-roundup.js  hand-picked demo or full game IDs
//   PREVIEW=true node server/demo-roundup.js       write preview.html, no Mailjet calls

require("dotenv").config();

const fs = require("fs");
const path = require("path");
const Mailjet = require("node-mailjet");
const { fetchDemos } = require("./demos");
const { buildSubject, buildHtml, buildText } = require("./email");
const { createDraft, sendLater, sendReminder, requireEnv } = require("./draft-digest");
const { readState } = require("./state");
const { sponsorFor } = require("./sponsor");
const { roundupToday, festTitle, needsDates } = require("./next-fest");

// The check (GitHub's schedule, cron-job.org): the roundup goes out once per Next Fest, on its
// second day or a later day of it. Returns the fest to send it for, or null.
async function festDay() {
  const fest = roundupToday();
  if (fest) {
    const mailjet = Mailjet.apiConnect(requireEnv("MJ_APIKEY_PUBLIC"), requireEnv("MJ_APIKEY_PRIVATE"));
    const res = await mailjet.get("campaigndraft", { version: "v3" }).request({}, { Sort: "ID DESC", Limit: 100 });
    const sent = (res.body.Data || []).find((d) => String(d.Title).startsWith(festTitle(fest)));
    if (sent) {
      console.log(`Next Fest ${fest.start}: roundup already made (campaign ${sent.ID}); nothing to do`);
      return null;
    }
    console.log(`Next Fest ${fest.start} to ${fest.end}: sending the demo roundup`);
    return fest;
  }
  if (needsDates()) {
    const mailjet = Mailjet.apiConnect(requireEnv("MJ_APIKEY_PUBLIC"), requireEnv("MJ_APIKEY_PRIVATE"));
    await mailjet.post("send", { version: "v3.1" }).request({
      Messages: [{
        From: { Email: requireEnv("MJ_FROM_EMAIL"), Name: "Steam Free Games bot" },
        To: [{ Email: requireEnv("TEST_RECIPIENT") }],
        Subject: "Add the next Steam Next Fest dates",
        TextPart: "No upcoming Steam Next Fest is listed, so no demo roundup will go out by itself. When Valve announces the next one (https://partner.steamgames.com/doc/marketing/upcoming_events), add its dates to server/next-fest.js in the steamfreegamesmail repo.",
      }],
    });
    console.log("no upcoming Next Fest listed; reminder emailed");
  } else console.log("not a Next Fest roundup day");
  return null;
}

async function main() {
  // Sends only on a Next Fest's second day, unless asked to send now (DEMO_MODE=send, the
  // workflow's "send" mode). Run locally without DEMO_MODE, it sends.
  const mode = process.env.DEMO_MODE || (process.env.GITHUB_ACTIONS ? "check" : "send");
  const fest = mode === "send" ? roundupToday() : await festDay();
  if (mode !== "send" && !fest) return;
  const limit = Number(process.env.DEMO_COUNT) || 3;
  const appIds = String(process.env.DEMO_APPIDS || "")
    .split(/[\s,]+/)
    .filter((id) => /^\d+$/.test(id));

  const demos = await fetchDemos({ limit, appIds });
  if (demos.length === 0) throw new Error("no demos found");

  const subject = buildSubject(demos);
  const sponsor = sponsorFor(new Date(), readState().sponsorsUsed);
  const html = buildHtml(demos, sponsor);
  const text = buildText(demos, sponsor);
  console.log(`subject: ${subject}`);
  for (const d of demos) console.log(`  + ${d.title} (${d.url})`);
  if (sponsor) console.log(`  sponsor: ${sponsor.name || sponsor.title}`);

  if (process.env.PREVIEW === "true") {
    const file = path.join(__dirname, "..", "preview.html");
    fs.writeFileSync(file, html);
    console.log(`preview written to ${file}`);
    return;
  }

  const mailjet = Mailjet.apiConnect(requireEnv("MJ_APIKEY_PUBLIC"), requireEnv("MJ_APIKEY_PRIVATE"));
  const id = await createDraft(mailjet, { subject, html, text, games: demos, title: fest ? festTitle(fest) : "" });
  if (!id) return;
  console.log(`created draft ${id}, test sent to ${process.env.TEST_RECIPIENT}`);
  const at = await sendLater(mailjet, id);
  try {
    await sendReminder(mailjet, { id, subject, games: demos, at });
  } catch (error) {
    console.error(`reminder failed: ${error.response?.data ? JSON.stringify(error.response.data) : error.message}`);
  }
}

main().catch((error) => {
  console.error(error.response?.data ? JSON.stringify(error.response.data) : error.message);
  process.exit(1);
});
