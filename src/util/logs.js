const { baseEmbed, HR } = require('./panelUi');
const { palette } = require('./theme');

async function sendLog(guild, { title, description, color = palette.champagne }) {
  const { getSettings } = require('../db');
  const settings = getSettings(guild.id);

  if (!settings?.logChannelId) return;

  const ch =
    guild.channels.cache.get(settings.logChannelId) ||
    (await guild.channels.fetch(settings.logChannelId).catch(() => null));
  if (!ch?.isTextBased()) return;

  const embed = baseEmbed({
    title,
    description: description ? `${HR}\n${description}` : undefined,
    guild,
  });

  if (color != null) embed.setColor(color);

  await ch.send({ embeds: [embed] }).catch(() => null);
}

module.exports = { sendLog, palette };