const { ChannelType, VideoQualityMode } = require('discord.js');
const config = require('../config');
const {
  getSettings,
  insertRoom,
  findOwnedPrivateRoom,
  getRoomsByGuild,
  getUserRoomPrefs,
  deleteRoomRecord,
  getGeneratorById,
  takeGeneratorSeq,
  setRoomPanelMessage,
} = require('../db');
const { memberHasAnyRole, fetchMemberFresh } = require('../util/permissions');
const { sendLog, palette } = require('../util/logs');
const { withLock, isLocked } = require('../util/locks');
const { noAccessDmEmbed } = require('../util/theme');
const { applyNamePattern, buildRoomOverwrites } = require('./templates');
const { deleteRoom } = require('./deleteRoom');
const { postHubPanel } = require('./hub');

const createCooldowns = new Map();

function createLockKey(guildId, memberId, generatorId) {
  return `create:${guildId}:${memberId}:${generatorId}`;
}

function isRateLimitError(err) {
  return (
    err?.name === 'RateLimitError' ||
    err?.status === 429 ||
    err?.httpStatus === 429 ||
    err?.code === 429
  );
}

function rateLimitBackoffMs(err) {
  if (typeof err?.timeout === 'number' && err.timeout > 0) {
    return Math.min(Math.max(err.timeout, 250), 5000);
  }
  if (typeof err?.retryAfter === 'number' && err.retryAfter > 0) {
    return Math.min(Math.max(Math.ceil(err.retryAfter * 1000), 250), 5000);
  }
  return 800;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendDmEmbed(user, embed) {
  try {
    const dm = await user.createDM();
    await dm.send({ embeds: [embed] });
  } catch {
    /* ignore */
  }
}

function resolveParentId(guild, generator, settings, triggerParentId) {
  if (generator.targetCategoryId) return generator.targetCategoryId;
  if (triggerParentId) return triggerParentId;
  if (settings?.categoryId) return settings.categoryId;
  const cached = guild.channels.cache.get(generator.triggerChannelId);
  if (cached?.parentId) return cached.parentId;
  return null;
}

async function createVoiceChannel(guild, createOptions) {
  try {
    return await guild.channels.create(createOptions);
  } catch (err) {
    if (!isRateLimitError(err)) throw err;
    await sleep(rateLimitBackoffMs(err));
    return guild.channels.create(createOptions);
  }
}

async function createFromGenerator(member, generator, options = {}) {
  const guild = member.guild;
  const settings = getSettings(guild.id);
  const {blocked,denyRole}=require('./verification');
  if (blocked(member, settings?.unverifiedRoleId)) return member.voice.disconnect('Требуется верификация');
  const template = generator.template;
  const isPrivate = generator.mode === 'private';
  const lockKey = createLockKey(guild.id, member.id, generator.id);

  if (isLocked(lockKey)) {
    await member.voice.disconnect('Already creating room').catch(() => null);
    return;
  }

  return withLock(lockKey, async () => {
    // Prefer cache — Discord already sent member on voiceStateUpdate
    let freshMember = member;
    const roleGate = isPrivate
      ? settings?.privateRoleIds?.length
        ? settings.privateRoleIds
        : template.allowed_role_ids
      : template.allowed_role_ids;

    if (Array.isArray(roleGate) && roleGate.length > 0) {
      if (!memberHasAnyRole(freshMember, roleGate)) {
        // One fetch only when gate fails on stale cache
        freshMember = await fetchMemberFresh(member);
        if (!memberHasAnyRole(freshMember, roleGate)) {
          await freshMember.voice.disconnect('No room role').catch(() => null);
          void sendDmEmbed(freshMember.user, noAccessDmEmbed(guild.name));
          void sendLog(guild, {
            title: 'Отказ: нет роли',
            description: `${freshMember} без роли для генератора #${generator.id}.`,
            color: palette.danger,
          });
          return;
        }
      }
    }

    const cooldown = Math.min(
      settings?.createCooldownMs || config.createCooldownMs,
      2000
    );
    const now = Date.now();
    const cdKey = `${guild.id}:${freshMember.id}`;
    const last = createCooldowns.get(cdKey) || 0;
    if (now - last < cooldown) {
      await freshMember.voice.disconnect('Cooldown').catch(() => null);
      return;
    }

    if (template.one_per_user || isPrivate) {
      const existing = isPrivate
        ? findOwnedPrivateRoom(guild.id, freshMember.id)
        : getRoomsByGuild(guild.id).find(room =>
            room.type === 'template' && room.generatorId === generator.id &&
            room.ownerIds.includes(freshMember.id)
          );
      if (existing) {
        const channel = guild.channels.cache.get(existing.channelId) ||
          await guild.channels.fetch(existing.channelId).catch(error => {
            if (error.code !== 10003) throw error;
            return null;
          });
        if (channel) {
          await freshMember.voice.setChannel(channel);
          return;
        }
        deleteRoomRecord(existing.channelId);
      }
    }

    let parentId = resolveParentId(
      guild,
      generator,
      settings,
      options.triggerParentId ?? null
    );
    if (!parentId) {
      const trigger = await guild.channels.fetch(generator.triggerChannelId).catch(() => null);
      parentId = trigger?.parentId || null;
    }
    if (!parentId) {
      await freshMember.voice.disconnect('No category').catch(() => null);
      return;
    }

    createCooldowns.set(cdKey, now);

    const prefs = isPrivate ? getUserRoomPrefs(guild.id, freshMember.id) : null;
    const pattern = isPrivate ? prefs?.name || template.name_pattern : template.name_pattern;
    const extra = String(pattern || '').includes('{seq}')
      ? { seq: takeGeneratorSeq(generator.id) }
      : undefined;
    const channelName = applyNamePattern(pattern, freshMember, extra);

    const userLimit = isPrivate
      ? Math.max(0, Math.min(99, prefs?.userLimit ?? template.user_limit ?? 0))
      : Math.max(0, Math.min(99, template.user_limit || 0));

    const locked = isPrivate ? Boolean(prefs?.locked ?? template.locked) : Boolean(template.locked);
    const hidden = isPrivate ? Boolean(prefs?.hidden ?? template.hidden) : Boolean(template.hidden);

    const botId = guild.members.me?.id || guild.client.user.id;
    const createOptions = {
      name: channelName,
      type: ChannelType.GuildVoice,
      parent: parentId,
      userLimit,
      nsfw: Boolean(template.nsfw),
      permissionOverwrites: denyRole(buildRoomOverwrites(
        guild,
        botId,
        freshMember.id,
        template,
        { locked, hidden },
        settings?.staffRoleIds || []
      ),settings?.unverifiedRoleId),
      reason: `rooms:gen#${generator.id}`,
    };

    if (template.bitrate) {
      createOptions.bitrate = Math.min(template.bitrate, guild.maximumBitrate || 96000);
    }
    const rtcRegion =
      isPrivate && prefs?.rtcRegion ? prefs.rtcRegion : template.rtc_region || null;
    if (rtcRegion) {
      createOptions.rtcRegion = rtcRegion;
    }
    if (template.video_quality_mode === VideoQualityMode.Auto || template.video_quality_mode === 1) {
      createOptions.videoQualityMode = VideoQualityMode.Auto;
    } else if (
      template.video_quality_mode === VideoQualityMode.Full ||
      template.video_quality_mode === 2
    ) {
      createOptions.videoQualityMode = VideoQualityMode.Full;
    }

    let channel;
    try {
      channel = await createVoiceChannel(guild, createOptions);
    } catch (err) {
      console.error('create room failed:', err?.message || err);
      void sendLog(guild, {
        title: 'Ошибка создания комнаты',
        description: `${freshMember} · gen #${generator.id}\n\`${String(err.message || err).slice(0, 500)}\``,
        color: palette.danger,
      });
      await freshMember.voice.disconnect('Create failed').catch(() => null);
      return;
    }

    insertRoom({
      channelId: channel.id,
      guildId: guild.id,
      generatorId: generator.id,
      type: isPrivate ? 'private' : 'template',
      ownerIds: [freshMember.id],
      locked,
      hidden,
      createdAt: Date.now(),
    });

    // Critical: move ASAP — panel/log after
    try {
      await freshMember.voice.setChannel(channel);
    } catch {
      await deleteRoom(guild.client, channel, 'Не удалось переместить владельца');
      return;
    }

    // Background: hub panel + audit log (do not hold user on trigger)
    void (async () => {
      try {
        const panelMessage = await postHubPanel(channel).catch(() => null);
        if (panelMessage?.id) setRoomPanelMessage(channel.id, panelMessage.id);
      } catch (err) {
        console.error('postHubPanel failed:', err);
      }
      void sendLog(guild, {
        title: isPrivate ? 'Приватная комната создана' : 'LFG-комната создана',
        description: `${freshMember} · <#${channel.id}> (\`${channel.name}\`) · gen #${generator.id}`,
        color: palette.sage,
      });
    })();
  });
}

async function createRoomForMember(member, generatorId) {
  const generator = getGeneratorById(generatorId);
  if (!generator) return;
  return createFromGenerator(member, generator);
}

module.exports = { createFromGenerator, createRoomForMember, createLockKey };
