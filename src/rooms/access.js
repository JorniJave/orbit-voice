const { PermissionFlagsBits } = require('discord.js');
const { getSettings } = require('../db');

function hasStaffRole(member, staffRoleIds) {
  if (!member?.roles?.cache || !staffRoleIds?.length) return false;
  return staffRoleIds.some((id) => member.roles.cache.has(id));
}

function canAccessPrivateRoom(channel, member, room) {
  if (!channel || !member || !room) return false;
  if (member.user?.bot) return true;
  if (room.ownerIds?.includes(member.id)) return true;
  if (!room.locked) return true;

  const overs = channel.permissionOverwrites?.cache;
  const userOver = overs?.get(member.id);
  if (userOver?.deny?.has(PermissionFlagsBits.Connect)) return false;

  const guildId = channel.guild?.id;
  const staffRoleIds = guildId ? getSettings(guildId)?.staffRoleIds || [] : [];
  if (hasStaffRole(member, staffRoleIds)) return true;

  if (!overs) return false;

  if (userOver?.allow?.has(PermissionFlagsBits.Connect)) return true;

  for (const roleId of member.roles.cache.keys()) {
    const roleOver = overs.get(roleId);
    if (!roleOver) continue;
    if (roleOver.deny.has(PermissionFlagsBits.Connect)) return false;
    if (roleOver.allow.has(PermissionFlagsBits.Connect)) return true;
  }

  const everyone = overs.get(channel.guild.roles.everyone.id);
  if (everyone?.deny.has(PermissionFlagsBits.Connect)) return false;
  if (everyone?.allow.has(PermissionFlagsBits.Connect)) return true;

  return false;
}

function canAccessRoom(channel, member, room) {
  if (!room) return false;
  if (room.type === 'private') return canAccessPrivateRoom(channel, member, room);
  return true;
}

module.exports = { canAccessPrivateRoom, canAccessRoom };
