const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const THEME = {
  color: parseInt(globalThis.botConfig?.color?.slice(1) || '765AF6', 16),
  accent: '▣',
  name: globalThis.botConfig?.title || 'Orbit Voice',
};

function onOff(v) {
  return v ? '`● вкл`' : '`○ выкл`';
}

function mentionList(ids, kind = 'role') {
  if (!ids?.length) return '—';
  const fmt = kind === 'user' ? (id) => `<@${id}>` : (id) => `<@&${id}>`;
  return ids.map(fmt).join(' · ');
}

function channelOr(id) {
  return id ? `<#${id}>` : '—';
}

const HR = '────────────────────';

function baseEmbed({ title, description, guild, fields }) {
  const embed = new EmbedBuilder()
    .setColor(THEME.color)
    .setAuthor({ name: `${THEME.name} · панель` })
    .setTitle(`${THEME.accent}  ${title}`)
    .setTimestamp(new Date());
  if (description) embed.setDescription(description);
  if (fields?.length) embed.addFields(fields);
  if (guild) {
    embed.setFooter({
      text: guild.name,
      iconURL: guild.iconURL({ size: 64 }) || undefined,
    });
  }
  return embed;
}

function field(name, value, inline = true) {
  return { name, value: String(value || '—').slice(0, 1024), inline };
}

function navButtons(prefix, items, activeKey, ownerId) {
  return new ActionRowBuilder().addComponents(
    ...items.map((it) => {
      const id = ownerId ? `${prefix}:${ownerId}:${it.id}` : `${prefix}:${it.id}`;
      const btn = new ButtonBuilder()
        .setCustomId(id)
        .setLabel(it.label)
        .setStyle(
          it.id === activeKey
            ? ButtonStyle.Primary
            : it.style || ButtonStyle.Secondary
        );
      if (it.emoji) btn.setEmoji(it.emoji);
      return btn;
    })
  );
}

module.exports = {
  THEME,
  HR,
  onOff,
  mentionList,
  channelOr,
  baseEmbed,
  field,
  navButtons,
};
