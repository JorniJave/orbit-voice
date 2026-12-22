const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');
const { getSettings, saveSettings, getRoom, setRoomPanelMessage } = require('../db');
const { hubEmbed } = require('../util/theme');
const { botOnlyTextOverwrites } = require('../util/channelPerms');
const { e } = require('../util/emojis');

function hubCustomId(action) {
  return `hub:${action}`;
}

function parseHubCustomId(customId) {
  const parts = String(customId || '').split(':');
  if (parts[0] !== 'hub' || parts.length < 2) return null;
  return { action: parts[1] };
}

function buildHubComponents({ locked = false, hidden = false } = {}) {
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(hubCustomId('lock_toggle'))
      .setLabel(locked ? 'Открыть' : 'Закрыть')
      .setEmoji(locked ? e('orbit_unlock', '🔓') : e('orbit_lock', '🔒'))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(hubCustomId('hide_toggle'))
      .setLabel(hidden ? 'Показать' : 'Скрыть')
      .setEmoji(e('orbit_settings', '👁️'))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(hubCustomId('limit'))
      .setLabel('Лимит')
      .setEmoji(e('orbit_voice', '👥'))
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(hubCustomId('rename'))
      .setLabel('Название')
      .setEmoji(e('orbit_profile', '✏️'))
      .setStyle(ButtonStyle.Primary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(hubCustomId('kick'))
      .setLabel('Кик')
      .setEmoji(e('orbit_close', '🚫'))
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(hubCustomId('transfer'))
      .setLabel('Передать')
      .setEmoji(e('orbit_profile', '🔁'))
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(hubCustomId('allow'))
      .setLabel('Доступ +')
      .setEmoji(e('orbit_unlock', '✅'))
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(hubCustomId('deny'))
      .setLabel('Доступ −')
      .setEmoji(e('orbit_lock', '⛔'))
      .setStyle(ButtonStyle.Secondary)
  );

  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(hubCustomId('style'))
      .setLabel('Elo / Режим')
      .setEmoji(e('orbit_coins', '🎯'))
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(hubCustomId('region'))
      .setLabel('Регион')
      .setEmoji(e('orbit_gems', '🌍'))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(hubCustomId('status'))
      .setLabel('Статус')
      .setEmoji(e('orbit_daily', '📣'))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(hubCustomId('bitrate'))
      .setLabel('Качество')
      .setEmoji(e('orbit_voice', '🔊'))
      .setStyle(ButtonStyle.Secondary)
  );

  const row4Buttons = [];
  row4Buttons.push(
    new ButtonBuilder()
      .setCustomId(hubCustomId('close'))
      .setLabel('Удалить комнату')
      .setEmoji(e('orbit_close', '🗑️'))
      .setStyle(ButtonStyle.Danger)
  );

  return [row1, row2, row3, new ActionRowBuilder().addComponents(...row4Buttons)];
}

async function refreshRoomPanel(channel, room) {
  if (!channel?.messages || !room) return null;
  const stored = getRoom(channel.id);
  const current = stored || room;
  const panelMessageId = current.panelMessageId || room.panelMessageId;
  if (!panelMessageId) return null;

  const msg = await channel.messages.fetch(panelMessageId).catch(() => null);
  if (!msg) return null;

  await msg
    .edit({
      components: buildHubComponents({
        locked: Boolean(current.locked),
        hidden: Boolean(current.hidden),
      }),
    })
    .catch(() => null);
  return msg;
}

async function postHubPanel(channel, state) {
  const room = getRoom(channel.id);
  const componentsState =
    state ||
    (room
      ? {
          locked: Boolean(room.locked),
          hidden: Boolean(room.hidden),
        }
      : undefined);

  const message = await channel.send({
    embeds: [hubEmbed(channel.guild)],
    components: buildHubComponents(componentsState),
  });

  if (room && typeof setRoomPanelMessage === 'function') {
    try {
      setRoomPanelMessage(channel.id, message.id);
    } catch (err) {
      console.error('setRoomPanelMessage failed:', err);
    }
  }

  return message;
}

async function ensureHubPanel(guild) {
  const settings = getSettings(guild.id);
  if (!settings) return null;

  let panelChannel = null;
  if (settings.panelChannelId) {
    panelChannel = await guild.channels.fetch(settings.panelChannelId).catch(() => null);
  }

  if (!panelChannel || panelChannel.type !== ChannelType.GuildText) {
    const me = guild.members.me;
    if (!me?.permissions.has(PermissionFlagsBits.ManageChannels)) return null;

    const parent = settings.categoryId || null;
    panelChannel = await guild.channels.create({
      name: 'настроить',
      type: ChannelType.GuildText,
      parent,
      permissionOverwrites: botOnlyTextOverwrites(guild, me.id),
    });
    saveSettings(guild.id, { panelChannelId: panelChannel.id, panelMessageId: null });
  }

  if (settings.panelMessageId) {
    const msg = await panelChannel.messages.fetch(settings.panelMessageId).catch(() => null);
    if (msg) {
      await msg
        .edit({ embeds: [hubEmbed(guild)], components: buildHubComponents() })
        .catch(() => null);
      return msg;
    }
  }

  const msg = await postHubPanel(panelChannel);
  saveSettings(guild.id, { panelChannelId: panelChannel.id, panelMessageId: msg.id });
  return msg;
}

module.exports = {
  hubCustomId,
  parseHubCustomId,
  buildHubComponents,
  postHubPanel,
  ensureHubPanel,
  refreshRoomPanel,
};
