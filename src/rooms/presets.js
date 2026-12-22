const { ChannelType } = require('discord.js');
const {
  getSettings,
  addGenerator,
  getGeneratorByTrigger,
  normalizeTemplate,
} = require('../db');
const { triggerOverwrites } = require('../util/channelPerms');

const PRESETS = {
  private: {
    trigger: '➕ Приватка',
    mode: 'private',
    limit: 0,
    locked: true,
    name_pattern: '{username}',
    owner_panel: true,
    one_per_user: true,
    text_in_voice: true,
    send_panel_in_channel: true,
  },
  '2x2': {
    trigger: '➕ 2x2',
    mode: 'template',
    limit: 4,
    locked: false,
    name_pattern: '2x2 {username} {seq}',
    owner_panel: true,
    send_panel_in_channel: true,
    text_in_voice: true,
  },
  '5x5': {
    trigger: '➕ 5x5',
    mode: 'template',
    limit: 10,
    locked: false,
    name_pattern: '5x5 {username} {seq}',
    owner_panel: true,
    send_panel_in_channel: true,
    text_in_voice: true,
  },
  orbit: {
    trigger: '➕ duel',
    mode: 'template',
    limit: 10,
    locked: false,
    name_pattern: 'duel {username} {seq}',
    owner_panel: true,
    send_panel_in_channel: true,
    text_in_voice: true,
  },
};

function templateFromPreset(preset, options = {}) {
  const resolvedMode = options.mode || preset.mode;
  const raw = {
    name_pattern: options.namePattern || preset.name_pattern,
    user_limit: options.userLimit != null ? options.userLimit : preset.limit,
    locked: Boolean(preset.locked),
    owner_panel: Boolean(preset.owner_panel),
    text_in_voice: preset.text_in_voice !== false,
    send_panel_in_channel: Boolean(preset.send_panel_in_channel),
    allowed_role_ids: resolvedMode === 'private' ? options.privateRoleIds || [] : [],
  };
  if (preset.one_per_user != null) raw.one_per_user = Boolean(preset.one_per_user);
  return normalizeTemplate(raw, resolvedMode);
}

function emptyResult(extra = {}) {
  return {
    ok: false,
    created: [],
    linked: [],
    skipped: [],
    errors: [],
    ...extra,
  };
}

async function ensurePresets(guild, { categoryId, me } = {}) {
  const settings = getSettings(guild.id);
  const parentId = categoryId || settings?.categoryId || null;
  if (!parentId) return emptyResult({ reason: 'no-category' });

  await guild.channels.fetch().catch(() => null);
  const parent =
    guild.channels.cache.get(parentId) ||
    (await guild.channels.fetch(parentId).catch(() => null));
  if (!parent || parent.type !== ChannelType.GuildCategory) {
    return emptyResult({ reason: 'no-category' });
  }

  const botId = me?.id || guild.members.me?.id;
  if (!botId) return emptyResult({ reason: 'no-bot' });

  const created = [];
  const linked = [];
  const skipped = [];
  const errors = [];

  for (const preset of Object.values(PRESETS)) {
    const matches = guild.channels.cache.filter(
      (ch) =>
        ch.parentId === parentId &&
        ch.type === ChannelType.GuildVoice &&
        ch.name === preset.trigger
    );
    const already = matches.find((ch) => getGeneratorByTrigger(ch.id));
    if (already) {
      skipped.push({ name: preset.trigger, channelId: already.id });
      continue;
    }

    let channel = matches.first() || null;
    let made = false;
    try {
      if (!channel) {
        const allowed = preset.mode === 'private' ? settings?.privateRoleIds || [] : [];
        channel = await guild.channels.create({
          name: preset.trigger,
          type: ChannelType.GuildVoice,
          parent: parentId,
          userLimit: 1,
          permissionOverwrites: triggerOverwrites(guild, botId, allowed),
        });
        made = true;
      } else if (channel.userLimit !== 1) {
        await channel.setUserLimit(1).catch(() => null);
      }

      const gen = addGenerator({
        guildId: guild.id,
        triggerChannelId: channel.id,
        mode: preset.mode,
        targetCategoryId: parentId,
        template: templateFromPreset(preset, {
          privateRoleIds: settings?.privateRoleIds || [],
        }),
      });

      if(!made) await require('./verification').applyVerification(channel);
      const row = {
        name: preset.trigger,
        channelId: channel.id,
        generatorId: gen.id,
      };
      if (made) created.push(row);
      else linked.push(row);
    } catch (err) {
      const message = String(err?.message || err);
      if (message.includes('UNIQUE') && channel) {
        skipped.push({ name: preset.trigger, channelId: channel.id });
      } else {
        errors.push({ name: preset.trigger, message: message.slice(0, 180) });
      }
    }
  }

  return { ok: true, categoryId: parentId, created, linked, skipped, errors };
}

module.exports = {
  PRESETS,
  ensurePresets,
  templateFromPreset,
};
