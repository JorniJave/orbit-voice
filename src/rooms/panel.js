const {
  ActionRowBuilder,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
  RoleSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  MessageFlags,
} = require('discord.js');
const {
  getRoom,
  findOwnedPanelRoom,
  deleteRoomRecord,
  getGeneratorById,
  saveUserRoomPrefs,
} = require('../db');
const { isRoomOwner } = require('../util/permissions');
const { parseHubCustomId, hubCustomId, refreshRoomPanel } = require('./hub');
const {
  setLocked,
  setHidden,
  setLimit,
  setName,
  setRegion,
  setBitrate,
  setVoiceStatus,
  permitTarget,
  rejectTarget,
  kickMember,
  transferOwner,
} = require('./actions');
const { hubConfirmEmbed } = require('../util/theme');
const { REGION_CHOICES, regionLabel } = require('./regions');
const {
  styleSelectOptions,
  buildStyledChannelName,
  STATUS_PRESETS,
  BITRATE_PRESETS,
  STYLE_PRESETS,
} = require('./styles');
const config = require('../config');

const NO_DEFER_ACTIONS = new Set([
  'rename',
  'limit',
  'rename_modal',
  'rename_raw_modal',
  'limit_modal',
  'style',
  'region',
  'status',
  'bitrate',
  'kick',
  'transfer',
  'allow',
  'deny',
]);

const EPHEMERAL = MessageFlags.Ephemeral;
const IGNORE_CODES = new Set([10062, 40060]); // Unknown / already acknowledged

function parsePanelCustomId(customId) {
  const hub = parseHubCustomId(customId);
  if (hub) return { kind: 'hub', action: hub.action, channelId: null };
  return null;
}

function isExpiredInteraction(err) {
  return IGNORE_CODES.has(err?.code) || IGNORE_CODES.has(err?.rawError?.code);
}

async function safeRespond(interaction, payload) {
  try {
    if (interaction.deferred) {
      if (!interaction.replied) return await interaction.editReply(payload);
      return await interaction.followUp(payload);
    }
    if (interaction.replied) return await interaction.followUp(payload);
    return await interaction.reply(payload);
  } catch (err) {
    if (isExpiredInteraction(err)) return null;
    throw err;
  }
}

function replyEphemeral(interaction, content, components) {
  const payload = { content, flags: EPHEMERAL };
  if (components) payload.components = components;
  return safeRespond(interaction, payload);
}

function replyEphemeralEmbed(interaction, embed, components) {
  const payload = { embeds: [embed], flags: EPHEMERAL };
  if (components) payload.components = components;
  return safeRespond(interaction, payload);
}

/** Ack within 3s so Discord doesn't expire the interaction during API work. */
async function deferPanel(interaction, action) {
  if (interaction.deferred || interaction.replied) return;
  if (NO_DEFER_ACTIONS.has(action)) return;
  if (action === 'style_pick' && interaction.values?.[0] === 'custom') return;
  try {
    await interaction.deferReply({ flags: EPHEMERAL });
  } catch (err) {
    if (isExpiredInteraction(err)) return;
    throw err;
  }
}

function panelAllowedFor(room, interaction) {
  if (!room) return false;
  // Private + any room owner can always use in-chat settings (LFG/trigger included)
  if (room.type === 'private') return true;
  if (interaction && isRoomOwner(room, interaction.user.id)) return true;
  const generator = room.generatorId ? getGeneratorById(room.generatorId) : null;
  return generator?.template?.owner_panel === true;
}

function renameModal(channel, room, { keepStyle = true } = {}) {
  const { extractStylePrefix, extractOwnerSuffix } = require('./styles');
  const prefix = keepStyle ? extractStylePrefix(channel.name) : null;
  const suffix =
    extractOwnerSuffix(channel.name, room, channel.guild) || channel.name;
  const prefill = prefix
    ? String(suffix).slice(0, config.maxChannelNameLength)
    : channel.name.slice(0, config.maxChannelNameLength);
  const label = prefix
    ? `Ник (тег «${prefix.slice(0, 40)}» сохранится)`
    : 'Название';

  return new ModalBuilder()
    .setCustomId(hubCustomId(keepStyle ? 'rename_modal' : 'rename_raw_modal'))
    .setTitle(prefix ? 'Ник / хвост названия' : 'Новое название комнаты')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('name')
          .setLabel(label.slice(0, 45))
          .setStyle(TextInputStyle.Short)
          .setMinLength(1)
          .setMaxLength(config.maxChannelNameLength)
          .setRequired(true)
          .setValue(prefill.slice(0, config.maxChannelNameLength))
      )
    );
}

async function resolvePanelRoom(interaction, { requireOwner, requirePanel }) {
  let room = getRoom(interaction.channelId);
  if (!room && !requireOwner) {
    const voiceId = interaction.member?.voice?.channelId;
    if (voiceId) room = getRoom(voiceId);
  }
  if (!room) room = findOwnedPanelRoom(interaction.guildId, interaction.user.id);

  if (!room) {
    await replyEphemeral(
      interaction,
      'У вас нет активной комнаты. Зайдите в триггер-канал, чтобы создать свою.'
    );
    return null;
  }

  if (requirePanel && !panelAllowedFor(room, interaction)) {
    console.warn('[hub] panel denied', {
      userId: interaction.user.id,
      interactionChannelId: interaction.channelId,
      roomChannelId: room.channelId,
      roomType: room.type,
      ownerIds: room.ownerIds,
      generatorId: room.generatorId,
    });
    await replyEphemeral(
      interaction,
      'Нет доступа к панели этой комнаты. Нужно быть **владельцем** комнаты (создателем из триггера).'
    );
    return null;
  }

  if (requireOwner && !isRoomOwner(room, interaction.user.id)) {
    console.warn('[hub] owner denied', {
      userId: interaction.user.id,
      roomChannelId: room.channelId,
      ownerIds: room.ownerIds,
    });
    await replyEphemeral(interaction, 'Только владелец комнаты может это сделать.');
    return null;
  }

  return room;
}

async function fetchVoiceChannel(guild, channelId) {
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildVoice) {
    deleteRoomRecord(channelId);
    return null;
  }
  return channel;
}

function accessRows(action) {
  const allowing = action === 'allow';
  const userSelect = new UserSelectMenuBuilder()
    .setCustomId(hubCustomId(allowing ? 'allow_select' : 'deny_select'))
    .setPlaceholder(allowing ? 'Кому выдать доступ' : 'У кого забрать доступ')
    .setMinValues(1)
    .setMaxValues(1);
  const roleSelect = new RoleSelectMenuBuilder()
    .setCustomId(hubCustomId(allowing ? 'allow_role' : 'deny_role'))
    .setPlaceholder(allowing ? 'Какой роли выдать доступ' : 'У какой роли забрать доступ')
    .setMinValues(1)
    .setMaxValues(1);
  return [
    new ActionRowBuilder().addComponents(userSelect),
    new ActionRowBuilder().addComponents(roleSelect),
  ];
}

async function handlePanelInteraction(interaction) {
  const parsed = parsePanelCustomId(interaction.customId);
  if (!parsed) return false;

  let { action } = parsed;
  await deferPanel(interaction, action);

  if (action === 'claim') {
    await replyEphemeral(interaction, 'Только владелец может передать комнату.');
    return true;
  }
  const room = await resolvePanelRoom(interaction, {
    requireOwner: true,
    requirePanel: true,
  });
  if (!room) return true;

  if (action === 'lock_toggle') action = room.locked ? 'unlock' : 'lock';
  if (action === 'hide_toggle') action = room.hidden ? 'show' : 'hide';

  const channel = await fetchVoiceChannel(interaction.guild, room.channelId);
  if (!channel) {
    await replyEphemeral(interaction, 'Голосовой канал не найден.');
    return true;
  }

  const actorId = interaction.user.id;

  if (action === 'lock' || action === 'unlock') {
    const locked = action === 'lock';
    await setLocked(channel, room, locked, actorId);
    await replyEphemeral(interaction, locked ? 'Комната закрыта.' : 'Комната открыта.');
    await refreshRoomPanel(channel, room);
    return true;
  }

  if (action === 'hide' || action === 'show') {
    const hidden = action === 'hide';
    await setHidden(channel, room, hidden, actorId);
    await replyEphemeral(interaction, hidden ? 'Комната скрыта.' : 'Комната снова видна.');
    await refreshRoomPanel(channel, room);
    return true;
  }

  if (action === 'rename') {
    await interaction.showModal(renameModal(channel, room));
    return true;
  }

  if (action === 'rename_modal' || action === 'rename_raw_modal') {
    const { mergeRenameKeepingStyle } = require('./styles');
    const raw = interaction.fields.getTextInputValue('name');
    const next =
      action === 'rename_raw_modal'
        ? raw
        : mergeRenameKeepingStyle(channel.name, raw) || raw;
    const result = await setName(channel, room, next, actorId);
    if (!result.ok) {
      await replyEphemeral(interaction, 'Название не может быть пустым.');
      return true;
    }
    await replyEphemeral(interaction, `Название изменено на **${result.name}**.`);
    return true;
  }

  if (action === 'limit') {
    const modal = new ModalBuilder()
      .setCustomId(hubCustomId('limit_modal'))
      .setTitle('Лимит участников')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('limit')
            .setLabel('0 = без лимита, максимум 99')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setValue(String(channel.userLimit || 0))
        )
      );
    await interaction.showModal(modal);
    return true;
  }

  if (action === 'limit_modal') {
    const result = await setLimit(
      channel,
      room,
      interaction.fields.getTextInputValue('limit'),
      actorId
    );
    if (!result.ok) {
      await replyEphemeral(interaction, 'Укажите число от 0 до 99.');
      return true;
    }
    await replyEphemeral(
      interaction,
      result.limit === 0 ? 'Лимит снят.' : `Лимит установлен: **${result.limit}**.`
    );
    return true;
  }

  if (action === 'kick') {
    const members = [...channel.members.values()].filter(
      (m) => !m.user.bot && m.id !== interaction.user.id
    );
    if (!members.length) {
      await replyEphemeral(interaction, 'Некого кикать.');
      return true;
    }
    const select = new StringSelectMenuBuilder()
      .setCustomId(hubCustomId('kick_select'))
      .setPlaceholder('Выберите участника')
      .addOptions(
        members.slice(0, 25).map((m) => ({
          label: m.displayName.slice(0, 100),
          value: m.id,
        }))
      );
    await replyEphemeral(interaction, 'Кого выгнать из комнаты?', [
      new ActionRowBuilder().addComponents(select),
    ]);
    return true;
  }

  if (action === 'kick_select') {
    const targetId = interaction.values[0];
    const result = await kickMember(channel, targetId, actorId);
    if (!result.ok) {
      await replyEphemeral(interaction, 'Участник уже не в комнате.');
      return true;
    }
    await replyEphemeral(interaction, `Выгнан: <@${targetId}>`);
    return true;
  }

  if (action === 'transfer') {
    const select = new UserSelectMenuBuilder()
      .setCustomId(hubCustomId('transfer_select'))
      .setPlaceholder('Новый владелец')
      .setMinValues(1)
      .setMaxValues(1);
    await replyEphemeral(interaction, 'Выберите нового владельца (он должен быть в комнате):', [
      new ActionRowBuilder().addComponents(select),
    ]);
    return true;
  }

  if (action === 'transfer_select') {
    const targetId = interaction.values[0];
    if (!channel.members.has(targetId) || channel.members.get(targetId)?.user?.bot) {
      await replyEphemeral(interaction, 'Новый владелец должен быть в комнате.');
      return true;
    }
    if (targetId === actorId) {
      await replyEphemeral(interaction, 'Вы уже владелец.');
      return true;
    }
    await transferOwner(channel, room, targetId, actorId);
    await replyEphemeral(interaction, `Владелец передан: <@${targetId}>`);
    await refreshRoomPanel(channel, room);
    return true;
  }

  if (action === 'allow' || action === 'deny') {
    await replyEphemeral(
      interaction,
      action === 'allow' ? 'Кому разрешить вход?' : 'У кого забрать вход?',
      accessRows(action)
    );
    return true;
  }

  if (action === 'allow_select' || action === 'allow_role') {
    const targetId = interaction.values[0];
    const kind = action === 'allow_role' ? 'role' : 'user';
    if (!(await permitTarget(channel, targetId, kind)).ok) {
      await replyEphemeral(interaction,'Запрет для неверифицированных нельзя отменить через панель.');
      return true;
    }
    const mention = kind === 'role' ? `<@&${targetId}>` : `<@${targetId}>`;
    await replyEphemeral(interaction, `Доступ выдан: ${mention}`);
    return true;
  }

  if (action === 'deny_select' || action === 'deny_role') {
    const targetId = interaction.values[0];
    const kind = action === 'deny_role' ? 'role' : 'user';
    const result = await rejectTarget(channel, room, targetId, kind);
    if (!result.ok && result.reason === 'owner') {
      await replyEphemeral(interaction, 'Нельзя забрать доступ у владельца.');
      return true;
    }
    const mention = kind === 'role' ? `<@&${targetId}>` : `<@${targetId}>`;
    await replyEphemeral(interaction, `Доступ забран: ${mention}`);
    return true;
  }

  if (action === 'style') {
    const select = new StringSelectMenuBuilder()
      .setCustomId(hubCustomId('style_pick'))
      .setPlaceholder('Faceit / Premier / режим')
      .addOptions(styleSelectOptions());
    await replyEphemeralEmbed(
      interaction,
      hubConfirmEmbed({
        title: 'Elo / Режим',
        body: 'Префикс в названии канала. Суффикс с ником владельца сохранится, если был.',
        guild: interaction.guild,
      }),
      [new ActionRowBuilder().addComponents(select)]
    );
    return true;
  }

  if (action === 'style_pick') {
    const value = interaction.values[0];
    if (value === 'custom') {
      await interaction.showModal(renameModal(channel, room, { keepStyle: false }));
      return true;
    }
    const preset = STYLE_PRESETS.find((p) => p.value === value);
    const newName = buildStyledChannelName(value, channel.name, room, interaction.guild);
    if (!newName) {
      await replyEphemeralEmbed(
        interaction,
        hubConfirmEmbed({ title: 'Ошибка', body: 'Не удалось собрать название.', guild: interaction.guild })
      );
      return true;
    }
    const result = await setName(channel, room, newName, actorId);
    if (!result.ok) {
      await replyEphemeralEmbed(
        interaction,
        hubConfirmEmbed({ title: 'Ошибка', body: 'Название отклонено.', guild: interaction.guild })
      );
      return true;
    }
    if (room.type === 'private') {
      saveUserRoomPrefs(room.guildId, actorId, { nameStyle: value });
    }
    await replyEphemeralEmbed(
      interaction,
      hubConfirmEmbed({
        title: 'Режим применён',
        body: `**${preset?.label || value}**\nКанал: \`${result.name}\``,
        guild: interaction.guild,
      })
    );
    return true;
  }

  if (action === 'region') {
    const select = new StringSelectMenuBuilder()
      .setCustomId(hubCustomId('region_pick'))
      .setPlaceholder('Голосовой RTC-регион')
      .addOptions(
        REGION_CHOICES.map((c) => ({
          label: c.name.slice(0, 100),
          value: c.value,
          default: (channel.rtcRegion || 'auto') === c.value,
        }))
      );
    await replyEphemeralEmbed(
      interaction,
      hubConfirmEmbed({
        title: 'Регион',
        body: `Сейчас: **${regionLabel(channel.rtcRegion)}**`,
        guild: interaction.guild,
      }),
      [new ActionRowBuilder().addComponents(select)]
    );
    return true;
  }

  if (action === 'region_pick') {
    const value = interaction.values[0];
    const result = await setRegion(channel, room, value, actorId);
    await replyEphemeralEmbed(
      interaction,
      hubConfirmEmbed({
        title: 'Регион обновлён',
        body: `**${regionLabel(result.region)}** — переподключитесь к войсу, если пинг не сменился.`,
        guild: interaction.guild,
      })
    );
    return true;
  }

  if (action === 'status') {
    const select = new StringSelectMenuBuilder()
      .setCustomId(hubCustomId('status_pick'))
      .setPlaceholder('Статус под названием канала')
      .addOptions(
        STATUS_PRESETS.map((p) => ({
          label: p.label.slice(0, 100),
          value: p.value,
        }))
      );
    await replyEphemeralEmbed(
      interaction,
      hubConfirmEmbed({
        title: 'Статус канала',
        body: 'Виден всем в списке войсов (как в Discord «Выбрать статус канала»).',
        guild: interaction.guild,
      }),
      [new ActionRowBuilder().addComponents(select)]
    );
    return true;
  }

  if (action === 'status_pick') {
    const value = interaction.values[0];
    const text = value === '__clear__' ? null : value;
    try {
      await setVoiceStatus(channel, text);
    } catch (err) {
      await replyEphemeralEmbed(
        interaction,
        hubConfirmEmbed({
          title: 'Статус',
          body: `Не удалось: \`${String(err?.message || err).slice(0, 200)}\``,
          guild: interaction.guild,
        })
      );
      return true;
    }
    await replyEphemeralEmbed(
      interaction,
      hubConfirmEmbed({
        title: text ? 'Статус установлен' : 'Статус очищен',
        body: text ? `**${text}**` : 'Строка под каналом снята.',
        guild: interaction.guild,
      })
    );
    return true;
  }

  if (action === 'bitrate') {
    const cap = channel.guild.maximumBitrate || 96000;
    const options = BITRATE_PRESETS.filter((p) => Number(p.value) <= cap).map((p) => ({
      label: p.label,
      value: p.value,
      default: channel.bitrate === Number(p.value),
    }));
    if (!options.length) {
      await replyEphemeral(interaction, 'На сервере нельзя менять bitrate.');
      return true;
    }
    const select = new StringSelectMenuBuilder()
      .setCustomId(hubCustomId('bitrate_pick'))
      .setPlaceholder('Качество звука')
      .addOptions(options);
    await replyEphemeralEmbed(
      interaction,
      hubConfirmEmbed({
        title: 'Качество',
        body: `Сейчас: **${Math.round((channel.bitrate || 64000) / 1000)} kbps** (макс. сервера ${Math.round(cap / 1000)}).`,
        guild: interaction.guild,
      }),
      [new ActionRowBuilder().addComponents(select)]
    );
    return true;
  }

  if (action === 'bitrate_pick') {
    const value = interaction.values[0];
    const result = await setBitrate(channel, room, value, actorId);
    if (!result.ok) {
      await replyEphemeralEmbed(
        interaction,
        hubConfirmEmbed({ title: 'Качество', body: 'Недопустимое значение.', guild: interaction.guild })
      );
      return true;
    }
    await replyEphemeralEmbed(
      interaction,
      hubConfirmEmbed({
        title: 'Bitrate обновлён',
        body: `**${Math.round(result.bitrate / 1000)} kbps**`,
        guild: interaction.guild,
      })
    );
    return true;
  }

  if (action === 'close') {
    const { deleteRoom } = require('./deleteRoom');
    await replyEphemeral(interaction, 'Комната удаляется…');
    await deleteRoom(interaction.client, channel, 'Закрыта владельцем');
    return true;
  }

  return false;
}

module.exports = {
  handlePanelInteraction,
  parsePanelCustomId,
  hubCustomId,
};
