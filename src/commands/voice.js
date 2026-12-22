const { SlashCommandBuilder, ChannelType, MessageFlags } = require('discord.js');
const { getRoom, findOwnedPanelRoom, deleteRoomRecord } = require('../db');
const { isRoomOwner } = require('../util/permissions');
const { refreshRoomPanel } = require('../rooms/hub');
const {
  setLocked,
  setHidden,
  setLimit,
  setName,
  permitTarget,
  rejectTarget,
  kickMember,
  transferOwner,
} = require('../rooms/actions');
const config = require('../config');

const EPHEMERAL = MessageFlags.Ephemeral;

function accessTarget(user, role) {
  if (user && role) return 'both';
  if (user) return 'user';
  if (role) return 'role';
  return null;
}

async function loadChannel(guild, room) {
  const channel = await guild.channels.fetch(room.channelId).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildVoice) {
    deleteRoomRecord(room.channelId);
    return null;
  }
  return channel;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('voice')
    .setDescription('Управление голосовой комнатой')
    .setDefaultMemberPermissions(null)
    .addSubcommand((sc) => sc.setName('lock').setDescription('Закрыть комнату для входа'))
    .addSubcommand((sc) => sc.setName('unlock').setDescription('Открыть комнату для входа'))
    .addSubcommand((sc) =>
      sc
        .setName('hide')
        .setDescription('Скрыть или показать комнату')
        .addBooleanOption((o) =>
          o
            .setName('hidden')
            .setDescription('Скрыть (true) или показать (false)')
            .setRequired(true)
        )
    )
    .addSubcommand((sc) =>
      sc
        .setName('limit')
        .setDescription('Установить лимит участников')
        .addIntegerOption((o) =>
          o
            .setName('limit')
            .setDescription('Лимит, 0 — без лимита')
            .setMinValue(0)
            .setMaxValue(99)
            .setRequired(true)
        )
    )
    .addSubcommand((sc) =>
      sc
        .setName('name')
        .setDescription('Переименовать комнату')
        .addStringOption((o) =>
          o
            .setName('name')
            .setDescription('Новое название')
            .setMinLength(1)
            .setMaxLength(config.maxChannelNameLength)
            .setRequired(true)
        )
    )
    .addSubcommand((sc) =>
      sc
        .setName('permit')
        .setDescription('Выдать доступ пользователю или роли')
        .addUserOption((o) => o.setName('user').setDescription('Пользователь').setRequired(false))
        .addRoleOption((o) => o.setName('role').setDescription('Роль').setRequired(false))
    )
    .addSubcommand((sc) =>
      sc
        .setName('reject')
        .setDescription('Забрать доступ у пользователя или роли')
        .addUserOption((o) => o.setName('user').setDescription('Пользователь').setRequired(false))
        .addRoleOption((o) => o.setName('role').setDescription('Роль').setRequired(false))
    )
    .addSubcommand((sc) =>
      sc
        .setName('kick')
        .setDescription('Выгнать участника из комнаты')
        .addUserOption((o) => o.setName('user').setDescription('Участник').setRequired(true))
    )
    .addSubcommand((sc) =>
      sc
        .setName('transfer')
        .setDescription('Передать владение комнатой')
        .addUserOption((o) =>
          o.setName('user').setDescription('Новый владелец').setRequired(true)
        )
    ),

  async execute(interaction) {
    await interaction.deferReply({ flags: EPHEMERAL });

    const sub = interaction.options.getSubcommand();
    const voiceId = interaction.member?.voice?.channelId;
    let room = voiceId ? getRoom(voiceId) : null;
    if (!room) room = findOwnedPanelRoom(interaction.guildId, interaction.user.id);

    if (!room) {
      await interaction.editReply(
        'Нет активной комнаты. Зайдите в свою комнату или создайте её через триггер.'
      );
      return;
    }

    if (!isRoomOwner(room, interaction.user.id)) {
      await interaction.editReply('Только владелец комнаты может это сделать.');
      return;
    }

    const channel = await loadChannel(interaction.guild, room);
    if (!channel) {
      await interaction.editReply('Голосовой канал не найден.');
      return;
    }

    const actorId = interaction.user.id;

    if (sub === 'lock' || sub === 'unlock') {
      const locked = sub === 'lock';
      await setLocked(channel, room, locked, actorId);
      await interaction.editReply(locked ? 'Комната закрыта.' : 'Комната открыта.');
      await refreshRoomPanel(channel, room);
      return;
    }

    if (sub === 'hide') {
      const hidden = interaction.options.getBoolean('hidden', true);
      await setHidden(channel, room, hidden, actorId);
      await interaction.editReply(hidden ? 'Комната скрыта.' : 'Комната снова видна.');
      await refreshRoomPanel(channel, room);
      return;
    }

    if (sub === 'limit') {
      const result = await setLimit(
        channel,
        room,
        interaction.options.getInteger('limit', true),
        actorId
      );
      if (!result.ok) {
        await interaction.editReply('Укажите число от 0 до 99.');
        return;
      }
      await interaction.editReply(
        result.limit === 0 ? 'Лимит снят.' : `Лимит установлен: **${result.limit}**.`
      );
      return;
    }

    if (sub === 'name') {
      const result = await setName(
        channel,
        room,
        interaction.options.getString('name', true),
        actorId
      );
      if (!result.ok) {
        await interaction.editReply('Название не может быть пустым.');
        return;
      }
      await interaction.editReply(`Название изменено на **${result.name}**.`);
      return;
    }

    if (sub === 'permit' || sub === 'reject') {
      const user = interaction.options.getUser('user');
      const role = interaction.options.getRole('role');
      if (!accessTarget(user, role)) {
        await interaction.editReply('Укажите пользователя или роль.');
        return;
      }

      const lines = [];
      if (sub === 'permit') {
        if (user) {
          if (!(await permitTarget(channel, user.id, 'user')).ok) return interaction.editReply('Сначала нужна верификация.');
          lines.push(`Доступ выдан: <@${user.id}>`);
        }
        if (role) {
          if (!(await permitTarget(channel, role.id, 'role')).ok) return interaction.editReply('Для этой роли вход запрещён.');
          lines.push(`Доступ выдан: <@&${role.id}>`);
        }
      } else {
        if (user) {
          const result = await rejectTarget(channel, room, user.id, 'user');
          lines.push(
            result.ok ? `Доступ забран: <@${user.id}>` : 'Нельзя забрать доступ у владельца.'
          );
        }
        if (role) {
          await rejectTarget(channel, room, role.id, 'role');
          lines.push(`Доступ забран: <@&${role.id}>`);
        }
      }
      await interaction.editReply(lines.join('\n'));
      return;
    }

    if (sub === 'kick') {
      const user = interaction.options.getUser('user', true);
      if (!channel.members.has(user.id)) {
        await interaction.editReply('Участник не в комнате.');
        return;
      }
      const result = await kickMember(channel, user.id, actorId);
      if (!result.ok) {
        await interaction.editReply('Участник не в комнате.');
        return;
      }
      await interaction.editReply(`Выгнан: <@${user.id}>`);
      return;
    }

    if (sub === 'transfer') {
      const user = interaction.options.getUser('user', true);
      const target = channel.members.get(user.id);
      if (!target || target.user?.bot) {
        await interaction.editReply('Новый владелец должен быть в комнате.');
        return;
      }
      if (user.id === actorId) {
        await interaction.editReply('Вы уже владелец.');
        return;
      }
      await transferOwner(channel, room, user.id, actorId);
      await interaction.editReply(`Владелец передан: <@${user.id}>`);
      await refreshRoomPanel(channel, room);
      return;
    }

    await interaction.editReply('Неизвестная команда.');
  },
};
