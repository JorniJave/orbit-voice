function memberHasAnyRole(member, roleIds) {
  if (!member) return false;
  if (!Array.isArray(roleIds) || roleIds.length === 0) return true;
  return roleIds.some((id) => member.roles.cache.has(id));
}

async function fetchMemberFresh(member) {
  if (!member?.guild) return member;
  return member.guild.members.fetch(member.id).catch(() => member);
}

function isRoomOwner(room, userId) {
  if (!room || !Array.isArray(room.ownerIds) || userId == null) return false;
  const uid = String(userId);
  return room.ownerIds.some((id) => String(id) === uid);
}

function countHumans(channel) {
  if (!channel || !channel.members) return 0;
  return channel.members.filter((m) => !m.user.bot).size;
}

module.exports = {
  memberHasAnyRole,
  fetchMemberFresh,
  isRoomOwner,
  countHumans,
};
