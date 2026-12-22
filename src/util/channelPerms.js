const { OverwriteType, PermissionFlagsBits } = require('discord.js');

const DENY_EVERYONE_EXTRA = [
  PermissionFlagsBits.CreatePublicThreads,
  PermissionFlagsBits.CreatePrivateThreads,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.UseExternalApps,
];

function everyoneDeny(...extra) {
  return [...DENY_EVERYONE_EXTRA, ...extra];
}

function categoryOverwrites(guild, botId) {
  return [
    {
      id: guild.roles.everyone.id,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect],
      deny: everyoneDeny(),
    },
    {
      id: botId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.MoveMembers,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.ManageMessages,
      ],
    },
  ];
}

function botVoiceAllow(botId) {
  return {
    id: botId,
    allow: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.Connect,
      PermissionFlagsBits.ManageChannels,
      PermissionFlagsBits.MoveMembers,
      PermissionFlagsBits.Speak,
      PermissionFlagsBits.SendMessages,
    ],
  };
}

function triggerOverwrites(guild, botId, allowedRoleIds = []) {
  const roleId = require('../db').getSettings(guild.id)?.unverifiedRoleId;
  return require('../rooms/verification').denyRole(triggerBase(guild,botId,allowedRoleIds),roleId);
}

function triggerBase(guild, botId, allowedRoleIds) {
  if (!allowedRoleIds.length) {
    return [
      {
        id: guild.roles.everyone.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect],
        deny: everyoneDeny(),
      },
      botVoiceAllow(botId),
    ];
  }

  const overwrites = [
    {
      id: guild.roles.everyone.id,
      allow: [PermissionFlagsBits.ViewChannel],
      deny: everyoneDeny(PermissionFlagsBits.Connect),
    },
    botVoiceAllow(botId),
  ];

  for (const roleId of allowedRoleIds) {
    overwrites.push({
      id: roleId,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect],
    });
  }

  return overwrites;
}

function botOnlyTextOverwrites(guild, botId) {
  return [
    {
      id: guild.roles.everyone.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.UseApplicationCommands,
      ],
      deny: everyoneDeny(
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.AddReactions,
        PermissionFlagsBits.CreateInstantInvite
      ),
    },
    {
      id: botId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.UseApplicationCommands,
      ],
    },
  ];
}

function staffAllowBits() {
  return (
    PermissionFlagsBits.ViewChannel |
    PermissionFlagsBits.Connect |
    PermissionFlagsBits.Speak
  );
}

async function applyStaffOverwrites(channel, roleIds) {
  if (!channel?.permissionOverwrites) return false;
  const bits = staffAllowBits();
  const wanted = new Set(
    (Array.isArray(roleIds) ? roleIds : []).filter(Boolean).map(String)
  );

  const deletes = [];
  for (const ow of [...channel.permissionOverwrites.cache.values()]) {
    if (ow.type !== OverwriteType.Role) continue;
    if (wanted.has(String(ow.id))) continue;
    if (ow.allow?.bitfield !== bits) continue;
    if ((ow.deny?.bitfield ?? 0n) !== 0n) continue;
    deletes.push(channel.permissionOverwrites.delete(ow.id).catch(() => null));
  }

  wanted.delete(require('../db').getSettings(channel.guild.id)?.unverifiedRoleId);
  const edits = [...wanted].map((roleId) =>
    channel.permissionOverwrites
      .edit(
        roleId,
        {
          ViewChannel: true,
          Connect: true,
          Speak: true,
        },
        { type: OverwriteType.Role }
      )
      .catch(() => null)
  );

  await Promise.all([...deletes, ...edits]);
  return true;
}

function serializeOverwrites(channel) {
  if (!channel?.permissionOverwrites?.cache) return [];
  return [...channel.permissionOverwrites.cache.values()].map((ow) => ({
    id: ow.id,
    type: ow.type,
    allow: ow.allow.bitfield.toString(),
    deny: ow.deny.bitfield.toString(),
  }));
}

function deserializeOverwrites(preset, guild, botId, ownerId) {
  if (!Array.isArray(preset) || !preset.length) return null;

  const result = preset.map((ow) => ({
    id: ow.id,
    allow: BigInt(ow.allow || 0),
    deny: BigInt(ow.deny || 0),
  }));

  const botIdx = result.findIndex((o) => o.id === botId);
  const botAllow = botVoiceAllow(botId).allow.reduce((a, b) => a | b, 0n);
  if (botIdx >= 0) {
    result[botIdx].allow |= botAllow;
  } else {
    result.push({ id: botId, allow: botAllow, deny: 0n });
  }

  if (ownerId) {
    const ownerAllow =
      PermissionFlagsBits.ViewChannel |
      PermissionFlagsBits.Connect |
      PermissionFlagsBits.Speak |
      PermissionFlagsBits.Stream |
      PermissionFlagsBits.MoveMembers |
      PermissionFlagsBits.ManageChannels |
      PermissionFlagsBits.SendMessages |
      PermissionFlagsBits.ReadMessageHistory;
    const idx = result.findIndex((o) => o.id === ownerId);
    if (idx >= 0) {
      result[idx].allow |= ownerAllow;
      result[idx].deny &= ~ownerAllow;
    } else {
      result.push({ id: ownerId, allow: ownerAllow, deny: 0n });
    }
  }

  return result;
}

module.exports = {
  DENY_EVERYONE_EXTRA,
  everyoneDeny,
  categoryOverwrites,
  triggerOverwrites,
  botOnlyTextOverwrites,
  botVoiceAllow,
  staffAllowBits,
  applyStaffOverwrites,
  serializeOverwrites,
  deserializeOverwrites,
};
