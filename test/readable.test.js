// Run with: npm test. Checks that all-caps store descriptions are made readable (server/email.js). No network is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const { readable } = require("../server/email");

test("an all-caps description is put in sentence case, keeping the name and acronyms", () => {
  assert.equal(
    readable("DELVE INTO THE MINDS OF YOUR OPPONENTS. I'M IN THE CEREBRAL RPG MINDWAVE, WITH PVP!", "MINDWAVE"),
    "Delve into the minds of your opponents. I'm in the cerebral RPG MINDWAVE, with PvP!",
  );
  assert.equal(readable("BUILD A HOTEL IN SPACE. PLAY HOTEL GALACTIC NOW!", "Hotel Galactic"), "Build a hotel in space. Play Hotel Galactic now!");
});

test("a normal description is left exactly as the store has it", () => {
  const text = "A tiny spider in a VR-free 3D world, inspired by RPG classics. NEW: co-op mode!";
  assert.equal(readable(text, "A Webbing Journey"), text);
  assert.equal(readable("", "X"), "");
});
