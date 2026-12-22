const { ChannelType } = require('discord.js');
const {
  getSettings,
  getRoomsByGuild,
  getGeneratorsByGuild,
  deleteRoomRecord,
} = require('../db');
const { countHumans } = require('../util/permissions');
const { deleteRoom } = require('./deleteRoom');
const { sendLog, palette } = require('../util/logs');

async function cleanupGuild(client, guild) {
  let deletedTracked = 0;
  let deletedOrphans = 0;
  let clearedMissing = 0;

  const rooms = getRoomsByGuild(guild.id);
  for (const room of rooms) {
    const channel = await guild.channels.fetch(room.channelId).catch(() => null);
    if (!channel) {
      deleteRoomRecord(room.channelId);
      clearedMissing += 1;
      continue;
    }
    if (!channel.isVoiceBased()) {
      deleteRoomRecord(room.channelId);
      clearedMissing += 1;
      continue;
    }
    if (countHumans(channel) === 0) {
      await deleteRoom(client, channel, 'Cleanup: пустая tracked-комната');
      deletedTracked += 1;
    }
  }

  const generators = getGeneratorsByGuild(guild.id);
  const triggerIds = new Set(generators.map((g) => g.triggerChannelId));
  const categoryIds = new Set();
  const settings = getSettings(guild.id);
  if (settings?.categoryId) categoryIds.add(settings.categoryId);

  for (const gen of generators) {
    if (gen.targetCategoryId) categoryIds.add(gen.targetCategoryId);
    const trigger = await guild.channels.fetch(gen.triggerChannelId).catch(() => null);
    if (trigger?.parentId) categoryIds.add(trigger.parentId);
  }

  const trackedIds = new Set(getRoomsByGuild(guild.id).map((r) => r.channelId));

  for (const categoryId of categoryIds) {
    const category = await guild.channels.fetch(categoryId).catch(() => null);
    if (!category || category.type !== ChannelType.GuildCategory) continue;

    const children = category.children?.cache
      ? [...category.children.cache.values()]
      : guild.channels.cache.filter((c) => c.parentId === categoryId).map((c) => c);

    for (const channel of children) {
      if (!channel?.isVoiceBased?.()) continue;
      if (triggerIds.has(channel.id)) continue;
      if (trackedIds.has(channel.id)) continue;
      if (countHumans(channel) > 0) continue;
      const deleted = await channel.delete('Cleanup: orphan empty VC').catch(() => null);
      if (deleted) deletedOrphans += 1;
    }
  }

  await sendLog(guild, {
    title: 'Cleanup выполнен',
    description: [
      `Tracked пустые: **${deletedTracked}**`,
      `Orphan VC: **${deletedOrphans}**`,
      `Записи без канала: **${clearedMissing}**`,
    ].join('\n'),
    color: palette.champagne,
  });

  return { deletedTracked, deletedOrphans, clearedMissing };
}

module.exports = { cleanupGuild };
