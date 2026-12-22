const { PermissionFlagsBits, OverwriteType, PermissionsBitField } = require('discord.js');
const { getSettings, getGeneratorsByGuild, getRoomsByGuild } = require('../db');
const bits = [PermissionFlagsBits.Connect, PermissionFlagsBits.ViewChannel];
const bit = PermissionsBitField.resolve(bits);

function blocked(member, roleId) {
  return !!roleId && !member.user.bot && member.roles.cache.has(roleId);
}

function denyRole(list, roleId) {
  if (!roleId) return list;
  const entry = list.find(o => o.id === roleId);
  if (!entry) list.push({ id:roleId, type:OverwriteType.Role, deny:bits });
  else {
    entry.allow = PermissionsBitField.resolve(entry.allow ?? 0n) & ~bit;
    entry.deny = PermissionsBitField.resolve(entry.deny ?? 0n) | bit;
  }
  return list;
}

async function applyVerification(channel, previous) {
  const roleId = getSettings(channel.guild.id)?.unverifiedRoleId;
  const perms = channel.permissionOverwrites;
  const denied = id => perms.cache.get(id)?.deny.has(bit, false);
  if (roleId && !denied(roleId) && channel.guild.roles.cache.has(roleId)) {
    await perms.edit(roleId, {Connect:false,ViewChannel:false}, {type:OverwriteType.Role});
  }
  if (previous && previous !== roleId && perms.cache.get(previous)?.deny.any(bit, false) && channel.guild.roles.cache.has(previous)) {
    await perms.edit(previous, {Connect:null,ViewChannel:null}, {type:OverwriteType.Role});
  }
  for(const member of channel.members.values()) {
    if (blocked(member,roleId) && member.voice.channelId === channel.id)
      await member.voice.disconnect('Требуется верификация');
  }
}

async function syncVerification(guild,previous) {
  if(!previous && !getSettings(guild.id)?.unverifiedRoleId)return 0;
  const ids = new Set([...getGeneratorsByGuild(guild.id).map(g=>g.triggerChannelId),
    ...getRoomsByGuild(guild.id).map(r=>r.channelId)]);
  let failed=0;
  for(const id of ids) {
    try {
      const channel = await guild.channels.fetch(id);
      if (channel?.isVoiceBased()) await applyVerification(channel, previous);
    } catch(e) {
      if(e.code !== 10003) {
        console.error('Verification sync failed',id,e.message);
        failed++;
      }
    }
  }
  return failed;
}
module.exports={blocked,denyRole,applyVerification,syncVerification};
