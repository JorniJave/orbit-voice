const { getRoom, deleteRoomRecord, saveUserRoomPrefs } = require('../db');
const { sendLog, palette } = require('../util/logs');
const { countHumans } = require('../util/permissions');

async function deleteRoom(client, channel, reason = 'Комната пуста') {
  if (!channel) return;

  const room = getRoom(channel.id);
  const guild = channel.guild;
  const name = channel.name;
  const type = room?.type || 'unknown';
  const owners = room?.ownerIds?.map((id) => `<@${id}>`).join(', ') || '—';

  if (room?.type === 'private' && room.ownerIds?.[0] && guild) {
    saveUserRoomPrefs(guild.id, room.ownerIds[0], {
      name: channel.name,
      userLimit: channel.userLimit || 0,
      locked: room.locked,
      hidden: room.hidden,
    });
  }

  try {
    await channel.delete(reason);
  } catch (err) {
    if (err.code !== 10003) throw err;
  }
  deleteRoomRecord(channel.id);

  if (guild) {
    await sendLog(guild, {
      title: 'Комната удалена',
      description: `\`${name}\` (${type})\nВладелец(ы): ${owners}\nПричина: ${reason}`,
      color: palette.danger,
    });
  }
}

async function maybeDeleteIfEmpty(client, channel) {
  if (!channel) return;
  const room = getRoom(channel.id);
  if (!room) return;
  if (countHumans(channel) > 0) return;
  await deleteRoom(client, channel, 'Комната пуста');
}

module.exports = { deleteRoom, maybeDeleteIfEmpty };
