const fs = require("node:fs");
const {
  Client,
  Events,
  GatewayIntentBits: I,
  MessageFlags,
  ChannelType,
  PermissionFlagsBits: P,
} = require("discord.js");
const { DatabaseSync } = require("node:sqlite");
const { join } = require("node:path");
function create(c, db) {
  for (const [key, sample] of Object.entries(require("./config.example.json"))) {
    if (c[key] == null || typeof c[key] !== typeof sample || Array.isArray(c[key])) throw Error(key);
  }
  if (
    !["ru", "en"].includes(c.language) ||
    !/^#[0-9a-f]{6}$/i.test(c.color) ||
    !c.title?.trim()
  )
    throw Error("language / color / title");
  for (const [k, v] of Object.entries(c)) {
    if (k.endsWith("Id") && !/^\d{17,20}$/.test(v)) throw Error(k);
    if (
      typeof v === "number" &&
      (!Number.isSafeInteger(v) || v < 1 || v > 10000000)
    )
      throw Error(k);
  }
  const t = (en, ru) => (c.language === "ru" ? ru : en);
  const embeds = (description) => [
    { title: c.title, color: parseInt(c.color.slice(1), 16), description },
  ];
  const reply = (i, msg) =>
    i.editReply({ embeds: embeds(msg), allowedMentions: { parse: [] } });
  const no = t("Access denied.", "Нет доступа.");
  const busy = new Set();
  async function once(id, fn, skip) {
    if (busy.has(id)) return skip?.();
    busy.add(id);
    try {
      return await fn();
    } finally {
      busy.delete(id);
    }
  }
  const option = (name, type, description, extra = {}) => ({
    name,
    type,
    description,
    required: true,
    ...extra,
  });
  const cmd = (name, description, options = []) => ({
    name,
    description,
    options,
  });
  if (c.limit > 99 || c.generatorId === c.teamId) throw Error("limit / teamId");
  db.exec("CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, owner TEXT)");
  const rooms = db.prepare("SELECT * FROM rooms");
  const get = (id) => db.prepare("SELECT * FROM rooms WHERE id=?").get(id);
  async function clean(ch) {
    if (ch && get(ch.id) && !ch.members.size) {
      await ch.delete();
      db.prepare("DELETE FROM rooms WHERE id=?").run(ch.id);
    }
  }
  async function ready(g) {
    await g.channels.fetch();
    for (const r of rooms.all()) {
      const ch = g.channels.cache.get(r.id);
      if (ch) await clean(ch);
      else db.prepare("DELETE FROM rooms WHERE id=?").run(r.id);
    }
  }
  const events = {
    voiceStateUpdate: async (a, b) => {
      if (a.channelId === b.channelId) return;
      if (a.channel) await clean(a.channel);
      if (![c.generatorId, c.teamId].includes(b.channelId) || b.member.user.bot)
        return;
      await once(b.id, async () => {
        const team = b.channelId === c.teamId;
        const ch = await b.guild.channels.create({
          type: ChannelType.GuildVoice,
          parent: c.categoryId,
          userLimit: c.limit,
          name: (team ? c.teamPrefix : c.prefix) + " " + b.member.displayName,
          permissionOverwrites: [
            {
              id: b.guild.id,
              ...(team
                ? { allow: [P.Connect, P.ViewChannel] }
                : { deny: [P.Connect] }),
            },
            { id: b.id, allow: [P.Connect, P.ViewChannel] },
            {
              id: b.guild.members.me.id,
              allow: [
                P.ViewChannel,
                P.Connect,
                P.MoveMembers,
                P.ManageChannels,
              ],
            },
          ],
        });
        db.prepare("INSERT INTO rooms VALUES(?,?)").run(ch.id, b.id);
        try {
          if (b.member.voice.channelId === b.channelId) await b.setChannel(ch);
          else await clean(ch);
        } catch (e) {
          await clean(ch);
          throw e;
        }
      });
    },
  };
  const commands = [
    "lock",
    "unlock",
    "transfer",
    "invite",
    "limit",
    "rename",
  ].map((name, n) =>
    cmd(
      name,
      [
        t("Lock room", "Закрыть вход"),
        t("Open room", "Открыть вход"),
        t("Transfer ownership", "Передать комнату"),
        t("Allow a member", "Разрешить вход"),
        t("Set capacity", "Изменить лимит"),
        t("Rename room", "Переименовать"),
      ][n],
      n < 2
        ? []
        : n < 4
          ? [option("member", 6, t("Member", "Участник"))]
          : n === 4
            ? [
                option("size", 4, t("Seats", "Места"), {
                  min_value: 1,
                  max_value: 99,
                }),
              ]
            : [option("name", 3, t("Name", "Название"), { max_length: 90 })],
    ),
  );
  async function handle(i) {
    const ch = i.member.voice.channel;
    if (!ch || get(ch.id)?.owner !== i.user.id) return reply(i, no);
    const n = i.commandName,
      o = i.options;
    if (n === "limit") await ch.setUserLimit(o.getInteger("size"));
    else if (n === "rename") await ch.setName(o.getString("name"));
    else if (["invite", "transfer"].includes(n)) {
      const u = o.getUser("member");
      if (u.bot || (n === "transfer" && !ch.members.has(u.id)))
        return reply(i, no);
      await ch.permissionOverwrites.edit(u.id, {
        Connect: true,
        ViewChannel: true,
      });
      if (n === "transfer")
        db.prepare("UPDATE rooms SET owner=? WHERE id=?").run(u.id, ch.id);
    } else
      await ch.permissionOverwrites.edit(i.guild.id, {
        Connect: n === "unlock",
      });
    await reply(i, t("Room updated.", "Комната обновлена."));
  }
  return { commands, handle, ready, events };
}
async function start() {
  if (fs.existsSync(".env")) process.loadEnvFile();
  const c = require("./config.json");
  if (!process.env.DISCORD_TOKEN) throw Error("DISCORD_TOKEN");
  fs.mkdirSync("data", { recursive: true });
  const bot = create(
    c,
    new DatabaseSync(join("data", c.guildId.replace(/\D/g, "") + ".sqlite")),
  );
  const client = new Client({ intents: [I.Guilds, I.GuildVoiceStates] });
  const report = (e) => console.error("Discord error", e.code ?? e.name);
  client.once(Events.ClientReady, async () => {
    try {
      const g = await client.guilds.fetch(c.guildId);
      await g.commands.set(bot.commands);
      await bot.ready(g);
      console.log(c.title, "online");
    } catch (e) {
      report(e);
      process.exit(1);
    }
  });
  for (const [event, fn] of Object.entries(bot.events))
    client.on(event, (a, b) => {
      if (a.guild?.id === c.guildId)
        Promise.resolve()
          .then(() => fn(a, b))
          .catch(report);
    });
  client.on(Events.InteractionCreate, async (i) => {
    if (i.guildId !== c.guildId || !i.isChatInputCommand()) return;
    try {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      await bot.handle(i);
    } catch (e) {
      report(e);
      if (i.deferred)
        await i
          .editReply(
            c.language === "ru"
              ? "Ошибка. Проверьте права бота."
              : "Action failed. Check bot permissions.",
          )
          .catch(report);
    }
  });
  await client.login(process.env.DISCORD_TOKEN);
}
if (require.main === module)
  start().catch((e) => {
    console.error(e.code || e.message);
    process.exit(1);
  });
module.exports = create;
