const { PermissionFlagsBits, OAuth2Scopes } = require('discord.js');
const { getSettings, getRoomsByGuild, deleteRoomRecord } = require('../db');
const { ensureHubPanel } = require('../rooms/hub');
const { maybeDeleteIfEmpty } = require('../rooms/deleteRoom');

async function restoreGuildRooms(guild) {
  // Shared categories can contain unrelated permanent channels.
  for (const { channelId } of getRoomsByGuild(guild.id)) {
    try {
      const channel = await guild.channels.fetch(channelId);
      if (channel?.isVoiceBased()) await maybeDeleteIfEmpty(guild.client, channel);
    } catch (error) {
      if (error.code === 10003) deleteRoomRecord(channelId);
      else console.error('Room restore failed', channelId, error.message);
    }
  }
  await require('../rooms/verification').syncVerification(guild);
  if (getSettings(guild.id)) await ensureHubPanel(guild);
}

let readyOnce = false;

async function handleReady(client) {
  // discord.js can emit ready-like events more than once across reconnects
  if (readyOnce) {
    console.log(`Reconnected as ${client.user.tag}`);
    return;
  }
  readyOnce = true;

  console.log(`Logged in as ${client.user.tag}`);
  console.log(`Servers: ${client.guilds.cache.size} (мультисерверный режим)`);

  const inviteUrl = client.generateInvite({
    scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands],
    permissions: [PermissionFlagsBits.Administrator],
  });
  console.log(`Invite link:\n${inviteUrl}`);

  // Don't block the event loop for long — restore in background
  setImmediate(() => {
    (async () => {
      for (const guild of client.guilds.cache.values()) {
        try {
          console.log(`  · ${guild.name} (${guild.id})`);
          await restoreGuildRooms(guild);
        } catch (err) {
          console.error(`Restore failed for ${guild.id}:`, err);
        }
      }
    })().catch((err) => console.error('restore background error:', err));
  });
}

module.exports = { handleReady, restoreGuildRooms };
