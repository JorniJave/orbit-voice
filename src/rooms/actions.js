const { OverwriteType, PermissionFlagsBits, Routes } = require('discord.js');
const config = require('../config');
const {
  getSettings,
  updateRoomFlags,
  updateRoomOwners,
  getRoom,
  saveUserRoomPrefs,
} = require('../db');
const { sanitizeName } = require('./templates');
const { sendLog, palette } = require('../util/logs');

function persistPrivate(room, actorId, patch) {
  if (room?.type !== 'private') return;
  const userId = actorId || room.ownerIds?.[0];
  if (!userId || !room.guildId) return;
  saveUserRoomPrefs(room.guildId, userId, patch);
}

function overwriteType(kind) {
  return kind === 'role' ? OverwriteType.Role : OverwriteType.Member;
}

function staffRoleIdsOf(guildId) {
  const settings = guildId ? getSettings(guildId) : null;
  return Array.isArray(settings?.staffRoleIds) ? settings.staffRoleIds : [];
}

function personalConnect(channel, userId) {
  const overwrite = channel.permissionOverwrites?.cache?.get(userId);
  return {
    allow: Boolean(overwrite?.allow?.has(PermissionFlagsBits.Connect)),
    deny: Boolean(overwrite?.deny?.has(PermissionFlagsBits.Connect)),
  };
}

async function setLocked(channel, room, locked, actorId) {
  const next = Boolean(locked);
  await channel.permissionOverwrites.edit(channel.guild.roles.everyone, {
    Connect: next ? false : null,
  });
  updateRoomFlags(channel.id, next, room.hidden);
  room.locked = next;
  persistPrivate(room, actorId, { locked: next });
  await sendLog(channel.guild, {
    title: next ? 'Комната закрыта' : 'Комната открыта',
    description: `${actorId ? `<@${actorId}>` : '—'} · <#${channel.id}>`,
    color: palette.ember,
  });
  return room;
}

async function setHidden(channel, room, hidden, actorId) {
  const next = Boolean(hidden);
  await channel.permissionOverwrites.edit(channel.guild.roles.everyone, {
    ViewChannel: next ? false : null,
  });
  updateRoomFlags(channel.id, room.locked, next);
  room.hidden = next;
  persistPrivate(room, actorId, { hidden: next });
  return room;
}

async function setLimit(channel, room, limit, actorId) {
  const parsed = Number.parseInt(String(limit).trim(), 10);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 99) {
    return { ok: false, reason: 'range' };
  }
  await channel.setUserLimit(parsed);
  persistPrivate(room, actorId, { userLimit: parsed });
  return { ok: true, limit: parsed };
}

async function setName(channel, room, name, actorId) {
  const raw = String(name ?? '').trim();
  if (!raw) return { ok: false, reason: 'empty' };
  const clean = sanitizeName(raw.slice(0, config.maxChannelNameLength)).slice(
    0,
    config.maxChannelNameLength
  );
  if (!clean) return { ok: false, reason: 'empty' };
  await channel.setName(clean);
  persistPrivate(room, actorId, { name: clean });
  return { ok: true, name: clean };
}

async function permitTarget(channel, id, kind) {
  if (!id) return { ok: false, reason: 'missing' };
  const normalized = kind === 'role' ? 'role' : 'user';
  const denied = getSettings(channel.guild.id)?.unverifiedRoleId;
  if (denied && (normalized==='role' ? denied===id :
      require('./verification').blocked(await channel.guild.members.fetch({user:id,force:true}),denied)))
    return {ok:false, reason:'unverified'};
  await channel.permissionOverwrites.edit(
    id,
    { ViewChannel: true, Connect: true },
    { type: overwriteType(normalized) }
  );
  return { ok: true, id, kind: normalized };
}

async function rejectTarget(channel, room, id, kind) {
  if (!id) return { ok: false, reason: 'missing' };
  const normalized = kind === 'role' ? 'role' : 'user';

  if (normalized === 'user') {
    // User-level Connect deny applies to staff too. Only owners are refused.
    if (room?.ownerIds?.includes(id)) return { ok: false, reason: 'owner' };
    await channel.permissionOverwrites.edit(
      id,
      { Connect: false },
      { type: OverwriteType.Member }
    );
    const member = channel.members?.get(id);
    if (member) await member.voice.disconnect('Access revoked').catch(() => null);
    return { ok: true, id, kind: 'user' };
  }

  await channel.permissionOverwrites.edit(
    id,
    { Connect: false },
    { type: OverwriteType.Role }
  );

  const staffRoleIds = staffRoleIdsOf(channel.guild?.id || room?.guildId);
  const members = [...(channel.members?.values() || [])];
  let disconnected = 0;

  for (const member of members) {
    if (!member || member.user?.bot) continue;
    if (!member.roles?.cache?.has(id)) continue;
    if (room?.ownerIds?.includes(member.id)) continue;

    const personal = personalConnect(channel, member.id);
    const isStaff = staffRoleIds.some((roleId) => member.roles.cache.has(roleId));
    // Personal Connect deny beats the staff-role bypass.
    if (isStaff && !personal.deny) continue;
    if (personal.allow && !personal.deny) continue;

    await member.voice.disconnect('Role access revoked').catch(() => null);
    disconnected += 1;
  }

  return { ok: true, id, kind: 'role', disconnected };
}

async function kickMember(channel, userId, actorId) {
  const member = channel.members?.get(userId);
  if (!member || member.user?.bot) return { ok: false, reason: 'absent' };
  await member.voice.disconnect('Kicked from room').catch(() => null);
  await sendLog(channel.guild, {
    title: 'Кик из комнаты',
    description: `${actorId ? `<@${actorId}>` : '—'} выгнал <@${userId}> из <#${channel.id}>`,
    color: palette.danger,
  });
  return { ok: true, id: userId };
}

const transferring = new Set();

async function transferOwner(channel, room, newUserId, actorId) {
  const id = channel.id;
  const current = getRoom(id);
  if (transferring.has(id) || current?.ownerIds?.[0] !== actorId ||
      !actorId || actorId === newUserId || !channel.members.has(newUserId) ||
      channel.members.get(newUserId).user.bot) throw new Error('Передача недоступна');
  transferring.add(id);
  const permissions = channel.permissionOverwrites;
  const member = { type: OverwriteType.Member };
  const old = permissions.cache.get(newUserId);
  const grant = { Connect: true, ViewChannel: true, ManageChannels: true, MoveMembers: true,
    Speak: true, Stream: true, SendMessages: true, ReadMessageHistory: true };
  const clear = Object.fromEntries(Object.keys(grant).map(key => [key, null]));
  try {
    await permissions.edit(newUserId, grant, member);
    try {
      await permissions.edit(actorId, clear, member);
      try {
        updateRoomOwners(id, [newUserId]);
      } catch (error) {
        await permissions.edit(actorId, grant, member);
        throw error;
      }
      room.ownerIds = [newUserId];
      return room;
    } catch (error) {
      if (!old) await permissions.delete(newUserId);
      else {
        const restore = {};
        for (const key of Object.keys(grant)) {
          restore[key] = old.allow.has(key, false) ? true : old.deny.has(key, false) ? false : null;
        }
        await permissions.edit(newUserId, restore, member);
      }
      throw error;
    }
  } finally {
    transferring.delete(id);
  }
}

async function setRegion(channel, room, region, actorId) {
  const rtc = !region || region === 'auto' ? null : String(region);
  await channel.setRTCRegion(rtc);
  persistPrivate(room, actorId, { rtcRegion: rtc });
  return { ok: true, region: rtc };
}

async function setBitrate(channel, room, bitrate, actorId) {
  const parsed = Number.parseInt(String(bitrate), 10);
  if (!Number.isFinite(parsed) || parsed < 8000) {
    return { ok: false, reason: 'range' };
  }
  const cap = channel.guild.maximumBitrate || 96000;
  const value = Math.min(parsed, cap);
  await channel.setBitrate(value);
  return { ok: true, bitrate: value };
}

async function setVoiceStatus(channel, text) {
  const status = text == null || text === '' ? null : String(text).slice(0, 500);
  await channel.client.rest.put(Routes.channelVoiceStatus(channel.id), {
    body: { status },
  });
  return { ok: true, status };
}

module.exports = {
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
};
