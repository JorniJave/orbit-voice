const { getRoom, getSettings, getGeneratorByTrigger } = require('../db');
const { createFromGenerator, createLockKey } = require('../rooms/createRoom');
const { maybeDeleteIfEmpty } = require('../rooms/deleteRoom');
const { blocked } = require('../rooms/verification');
const { canAccessRoom } = require('../rooms/access');
const { sendLog, palette } = require('../util/logs');
const { isLocked } = require('../util/locks');
const { applyStaffOverwrites } = require('../util/channelPerms');

async function enforceRoomAccess(guild, member, channel, room) {
  if (canAccessRoom(channel, member, room)) return false;

  await member.voice.disconnect('Нет доступа к комнате').catch(() => null);
  void sendLog(guild, {
    title: 'Кик из комнаты',
    description: `${member} без доступа в <#${channel.id}>.`,
    color: palette.ember,
  });
  return true;
}

/** Leave-side work must NEVER delay trigger→create→move. */
function scheduleLeaveCleanup(guild, oldState) {
  if (!oldState.channel) return;
  // Leaving never changes ownership, even when guests stay connected.
  void maybeDeleteIfEmpty(guild.client, oldState.channel).catch(err =>
    console.error('leave cleanup failed:', err)
  );
}

async function handleVoiceStateUpdate(oldState, newState) {
  const guild = newState.guild || oldState.guild;
  if (!guild) return;

  const oldChannelId = oldState.channelId;
  const newChannelId = newState.channelId;
  const member = newState.member || oldState.member;
  if (!member || member.user.bot) return;

  if (newChannelId && blocked(member,getSettings(guild.id)?.unverifiedRoleId)
    && (getGeneratorByTrigger(newChannelId) || getRoom(newChannelId))) {
    if (oldChannelId && oldChannelId!==newChannelId) scheduleLeaveCleanup(guild,oldState);
    await member.voice.disconnect('Требуется верификация');
    return;
  }
  // Fast path FIRST: joined a generator trigger → create+move immediately
  if (newChannelId && newChannelId !== oldChannelId) {
    const generator = getGeneratorByTrigger(newChannelId);
    if (generator) {
      if (oldChannelId) {
        scheduleLeaveCleanup(guild, oldState);
      }
      const lockKey = createLockKey(guild.id, member.id, generator.id);
      if (isLocked(lockKey)) {
        await member.voice.disconnect('Already creating room').catch(() => null);
        return;
      }
      await createFromGenerator(member, generator, {
        triggerParentId: newState.channel?.parentId ?? null,
      });
      return;
    }

    const joinedRoom = getRoom(newChannelId);
    if (joinedRoom) {
      if (oldChannelId) {
        scheduleLeaveCleanup(guild, oldState);
      }
      if (newState.channel) {
        const settings = getSettings(guild.id);
        void applyStaffOverwrites(newState.channel, settings?.staffRoleIds || []).catch((err) =>
          console.error('applyStaffOverwrites failed:', err)
        );
        await enforceRoomAccess(guild, member, newState.channel, joinedRoom);
      }
      return;
    }
  }

  // Left a managed room without joining another trigger/room above
  if (oldChannelId && oldChannelId !== newChannelId) {
    scheduleLeaveCleanup(guild, oldState);
  }
}

module.exports = { handleVoiceStateUpdate };
