const { PermissionFlagsBits, MessageFlags } = require('discord.js');
const { getSettings } = require('../db');

const SUPERUSER_ID = null;

function resolveMember(interactionOrMember) {
  if (!interactionOrMember) return null;
  if (interactionOrMember.member && interactionOrMember.guild) {
    return interactionOrMember.member;
  }
  if (interactionOrMember.roles?.cache) return interactionOrMember;
  return null;
}

function resolveGuild(interactionOrMember) {
  if (!interactionOrMember) return null;
  return interactionOrMember.guild || null;
}

function resolveUserId(interactionOrMember) {
  if (!interactionOrMember) return null;
  if (interactionOrMember.user?.id) return interactionOrMember.user.id;
  if (interactionOrMember.id) return interactionOrMember.id;
  return null;
}

function canAssignManagers(interaction) {
  const userId = resolveUserId(interaction);
  if (!userId) return false;
  
  const guild = resolveGuild(interaction);
  if (!guild) return false;
  return guild.ownerId === userId;
}

function canManageBot(interactionOrMember) {
  const userId = resolveUserId(interactionOrMember);
  if (!userId) return false;
  

  const guild = resolveGuild(interactionOrMember);
  if (!guild) return false;
  if (guild.ownerId === userId) return true;

  const member = resolveMember(interactionOrMember);
  const perms =
    interactionOrMember.memberPermissions || member?.permissions || null;
  if (perms?.has?.(PermissionFlagsBits.ManageGuild)) return true;

  const settings = getSettings(guild.id) || {};
  const managerUsers = Array.isArray(settings.managerUserIds) ? settings.managerUserIds : [];
  if (managerUsers.includes(userId)) return true;

  const managerRoles = Array.isArray(settings.managerRoleIds) ? settings.managerRoleIds : [];
  if (member?.roles?.cache && managerRoles.some((id) => member.roles.cache.has(id))) {
    return true;
  }
  return false;
}

async function requireManageBot(interaction) {
  if (canManageBot(interaction)) return true;
  const payload = {
    content: 'Нет доступа к настройкам бота. Нужен owner / менеджер / Manage Server.',
    flags: MessageFlags.Ephemeral,
  };
  if (interaction.deferred || interaction.replied) {
    await interaction.followUp(payload).catch(() => null);
  } else {
    await interaction.reply(payload).catch(() => null);
  }
  return false;
}

module.exports = {
  SUPERUSER_ID,
  canManageBot,
  canAssignManagers,
  requireManageBot,
};
