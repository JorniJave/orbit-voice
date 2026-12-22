const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const create = require("./app");
const c = require("./config.example.json");
let seq = 1;
for (const key of Object.keys(c))
  if (key.endsWith("Id")) c[key] = String(seq++).repeat(18);
function setup(language = "en") {
  const db = new DatabaseSync(":memory:");
  const bot = create({ ...c, language }, db);
  let message;
  const guild = { id: c.guildId, members: { me: { id: "bot" } } };
  const i = {
    id: "a",
    guild,
    user: { id: "alice" },
    editReply: (x) => (message = x.embeds[0].description),
    memberPermissions: { has: () => false },
    options: {
      getUser: () => ({ id: "bob" }),
      getInteger: () => 20,
      getString: () => "support",
    },
  };
  const run = async (commandName) => {
    await bot.handle({ ...i, commandName });
    return message;
  };
  return { bot, db, i, run, guild };
}
test("rejects invalid language and missing guild", () => {
  for (const patch of [{ language: "xx" }, { guildId: "" }])
    assert.throws(() =>
      create({ ...c, ...patch }, new DatabaseSync(":memory:")),
    );
});
test("localized command descriptions", () => {
  const en = setup().bot.commands,
    ru = setup("ru").bot.commands;
  assert.deepEqual(
    en.map((x) => x.name),
    ru.map((x) => x.name),
  );
  en.forEach((x, j) => assert.notEqual(x.description, ru[j].description));
});
test("create once, lock, restrict controls, remove empty room", async () => {
  const { bot, run, i, guild, db } = setup();
  let deleted = false,
    created = 0,
    locked = false;
  const ch = {
    id: "room",
    members: new Map(),
    delete: async () => (deleted = true),
    permissionOverwrites: { edit: async (_, x) => (locked = !x.Connect) },
  };
  guild.channels = {
    create: async () => {
      created++;
      return ch;
    },
  };
  i.member = { voice: { channelId: c.generatorId }, user: i.user };
  const join = () =>
    bot.events.voiceStateUpdate(
      {},
      {
        id: i.user.id,
        guild,
        member: i.member,
        channelId: c.generatorId,
        setChannel: async (channel) => (i.member.voice.channel = channel),
      },
    );
  await Promise.all([join(), join()]);
  assert.equal(created, 1);
  await run("lock");
  assert.ok(locked);
  i.user = { id: "guest" };
  assert.equal(await run("unlock"), "Access denied.");
  await bot.events.voiceStateUpdate(
    { channelId: ch.id, channel: ch },
    { channelId: null },
  );
  assert.ok(deleted);
  assert.equal(db.prepare("SELECT * FROM rooms").get(), undefined);
});
