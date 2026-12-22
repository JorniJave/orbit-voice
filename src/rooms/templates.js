const { PermissionFlagsBits } = require('discord.js');
const config = require('../config');
const {
  everyoneDeny,
  deserializeOverwrites,
  botVoiceAllow,
  staffAllowBits,
} = require('../util/channelPerms');

function sanitizeName(name) {
  // Letters/numbers/punctuation/symbols/spaces; keep game-like * and ・ explicitly.
  return (
    String(name || 'Комната')
      .replace(/[^\p{L}\p{N}\p{P}\p{S}\p{Zs}*・]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, config.maxChannelNameLength) || 'Комната'
  );
}

function toBits(value) {
  if (value == null) return 0n;
  if (typeof value === 'bigint') return value;
  if (Array.isArray(value)) {
    return value.reduce((acc, bit) => acc | BigInt(bit), 0n);
  }
  return BigInt(value);
}

function injectStaff(overwrites, staffRoleIds) {
  const bits = staffAllowBits();
  for (const roleId of staffRoleIds || []) {
    if (!roleId) continue;
    const idx = overwrites.findIndex((o) => o.id === roleId);
    if (idx >= 0) {
      overwrites[idx].allow = toBits(overwrites[idx].allow) | bits;
      overwrites[idx].deny = toBits(overwrites[idx].deny) & ~bits;
    } else {
      overwrites.push({ id: roleId, allow: bits, deny: 0n });
    }
  }
  return overwrites;
}

function applyNamePattern(pattern, member, extra) {
  const nick = member.displayName || member.user?.username || 'user';
  const username = member.user?.username || nick;
  let raw = String(pattern || '{user}')
    .replaceAll('{username}', username)
    .replaceAll('{user}', nick)
    .replaceAll('{tag}', member.user?.tag || nick);
  if (extra?.seq != null) {
    raw = raw.replaceAll('{seq}', String(extra.seq));
  }
  return sanitizeName(raw);
}

function buildRoomOverwrites(guild, botId, ownerId, template, prefs, staffRoleIds) {
  const locked = prefs?.locked ?? template.locked;
  const hidden = prefs?.hidden ?? template.hidden;
  const textInVoice = template.text_in_voice !== false;

  if (template.permission_preset?.length) {
    const fromPreset = deserializeOverwrites(
      template.permission_preset,
      guild,
      botId,
      ownerId
    );
    if (fromPreset) {
      const everyone = fromPreset.find((o) => o.id === guild.roles.everyone.id);
      if (everyone) {
        if (hidden) {
          everyone.deny |= PermissionFlagsBits.ViewChannel;
          everyone.allow &= ~PermissionFlagsBits.ViewChannel;
        }
        if (locked) {
          everyone.deny |= PermissionFlagsBits.Connect;
          everyone.allow &= ~PermissionFlagsBits.Connect;
        }
        if (!textInVoice) {
          everyone.deny |= PermissionFlagsBits.SendMessages;
        }
      }
      return injectStaff(fromPreset, staffRoleIds);
    }
  }

  const everyoneAllow = guild.id === (process.env.SPECIAL_GUILD_ID || 'disabled')
    ? [PermissionFlagsBits.UseEmbeddedActivities, PermissionFlagsBits.UseApplicationCommands]
    : [];
  const everyoneDenyList = everyoneDeny();

  if (hidden) {
    everyoneDenyList.push(PermissionFlagsBits.ViewChannel);
  } else {
    everyoneAllow.push(PermissionFlagsBits.ViewChannel);
  }

  if (locked) {
    everyoneDenyList.push(PermissionFlagsBits.Connect);
  } else {
    everyoneAllow.push(PermissionFlagsBits.Connect);
  }

  if (!textInVoice) {
    everyoneDenyList.push(PermissionFlagsBits.SendMessages);
  } else {
    everyoneAllow.push(PermissionFlagsBits.SendMessages);
  }

  const ownerAllow = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.Connect,
    PermissionFlagsBits.Speak,
    PermissionFlagsBits.Stream,
    PermissionFlagsBits.MoveMembers,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
  ];

  const overwrites = [
    {
      id: guild.roles.everyone.id,
      allow: everyoneAllow,
      deny: everyoneDenyList,
    },
    { id: ownerId, allow: ownerAllow },
    botVoiceAllow(botId),
  ];

  for (const roleId of template.allowed_role_ids || []) {
    if (roleId === guild.roles.everyone.id) continue;
    overwrites.push({
      id: roleId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        ...(textInVoice ? [PermissionFlagsBits.SendMessages] : []),
      ],
    });
  }

  return injectStaff(overwrites, staffRoleIds);
}

module.exports = {
  sanitizeName,
  applyNamePattern,
  buildRoomOverwrites,
};
