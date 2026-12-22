const {
  SlashCommandBuilder,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  RoleSelectMenuBuilder,
  UserSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const {
  getSettings,
  saveSettings,
  getGeneratorsByGuild,
  getGeneratorById,
  updateGenerator,
} = require('../db');
const { canManageBot, canAssignManagers } = require('../util/access');
const {
  baseEmbed,
  field,
  onOff,
  mentionList,
  channelOr,
  navButtons,
  HR,
} = require('../util/panelUi');
const { e } = require('../util/emojis');

const PREFIX = 'rooms:settings';
const EPHEMERAL = MessageFlags.Ephemeral;

const NAV = [
  { id: 'home', label: 'Обзор', emoji: e('orbit_home', '🏠') },
  { id: 'gens', label: 'Генераторы', emoji: e('orbit_voice', '🔊') },
  { id: 'managers', label: 'Доступ', emoji: e('orbit_lock', '🛡️') },
  { id: 'roles', label: 'Роли / Логи', emoji: e('orbit_settings', '📋') },
];

function cid(ownerId, rest) {
  return `${PREFIX}:${ownerId}:${rest}`;
}

function parseSettingsCustomId(customId) {
  const id = String(customId || '');
  if (!id.startsWith(`${PREFIX}:`)) return null;
  const body = id.slice(PREFIX.length + 1);
  const i = body.indexOf(':');
  if (i < 0) return null;
  const ownerId = body.slice(0, i);
  if (!/^\d{17,20}$/.test(ownerId)) return null;
  return { customId: id, ownerId, rest: body.slice(i + 1) };
}

function nav(ownerId, active = 'home') {
  return navButtons(PREFIX, NAV, active, ownerId);
}

function menuLabel(name, kind, id) {
  const text = typeof name === 'string' ? name.trim() : '';
  if (text) return text.slice(0, 100);
  return `${kind} ${String(id).slice(-4)}`;
}

function roleMenuLabel(guild, id) {
  return menuLabel(guild?.roles?.cache?.get(id)?.name, 'role', id);
}

function userMenuLabel(guild, id) {
  const member = guild?.members?.cache?.get(id);
  return menuLabel(member?.displayName, 'user', id);
}

function mainEmbed(guild, settings, gens) {
  return baseEmbed({
    title: 'Панель комнат',
    description: `${HR}\nСтатус приваток. Генераторы и доступ — кнопками ниже.`,
    guild,
    fields: [
      field('📂 Категория', channelOr(settings?.categoryId)),
      field('📜 Логи', channelOr(settings?.logChannelId)),
      field('🎛️ Панель', channelOr(settings?.panelChannelId)),
      field('🔊 Генераторы', gens.length ? `**${gens.length}**` : '`нет`'),
    ],
  });
}

function gensPanel(gens, guild, ownerId) {
  const embed = baseEmbed({
    title: 'Генераторы',
    description: gens.length
      ? `${HR}\nВыберите генератор в меню ниже.`
      : `${HR}\nПока нет. Добавьте: \`/rooms generator add\``,
    guild,
    fields: gens.length
      ? gens.map((g) =>
          field(
            `#${g.id} · ${g.mode}`,
            `<#${g.triggerChannelId}>\n\`${g.template.name_pattern}\``,
            false
          )
        )
      : [field('Статус', '`пусто`', false)],
  });
  const rows = [nav(ownerId, 'gens')];
  if (gens.length) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(cid(ownerId, 'genpick'))
          .setPlaceholder('Выбрать генератор')
          .addOptions(
            gens.slice(0, 25).map((g) => ({
              label: `#${g.id} ${g.mode}`,
              description: g.template.name_pattern.slice(0, 50),
              value: String(g.id),
            }))
          )
      )
    );
  }
  return { embeds: [embed], components: rows };
}

function genDetail(gen, guild, ownerId) {
  const t = gen.template;
  const embed = baseEmbed({
    title: `Генератор #${gen.id}`,
    description: `${HR}\nШаблон голосового канала.`,
    guild,
    fields: [
      field('Триггер', `<#${gen.triggerChannelId}>`),
      field('Режим', `\`${gen.mode}\``),
      field('Имя', `\`${t.name_pattern}\``, false),
      field('Лимит', t.user_limit ? `**${t.user_limit}**` : '`∞`'),
      field('Lock', onOff(t.locked)),
      field('Панель владельца', onOff(t.owner_panel)),
      field('Text-in-voice', onOff(t.text_in_voice)),
      field('One-per-user', onOff(t.one_per_user)),
      field(
        'Категория',
        gen.targetCategoryId ? `<#${gen.targetCategoryId}>` : '`как у триггера`',
        false
      ),
    ],
  });
  return {
    embeds: [embed],
    components: [
      nav(ownerId, 'gens'),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(cid(ownerId, `genlimit:${gen.id}`))
          .setLabel('Лимит')
          .setEmoji(e('orbit_voice', '👥'))
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(cid(ownerId, `genreset:${gen.id}`))
          .setLabel('Сброс')
          .setEmoji(e('orbit_settings', '♻️'))
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(cid(ownerId, `gentogglelock:${gen.id}`))
          .setLabel(t.locked ? 'Unlock' : 'Lock')
          .setEmoji(t.locked ? e('orbit_unlock', '🔓') : e('orbit_lock', '🔒'))
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(cid(ownerId, `gentogglepanel:${gen.id}`))
          .setLabel(t.owner_panel ? 'Panel off' : 'Panel on')
          .setEmoji(e('orbit_profile', '🎛️'))
          .setStyle(ButtonStyle.Secondary)
      ),
    ],
  };
}

function managersPanel(settings, canEdit, guild, ownerId) {
  const embed = baseEmbed({
    title: 'Доступ к настройкам',
    description: canEdit
      ? `${HR}\nКто может менять Rooms без Manage Server.`
      : `${HR}\nРедактировать список может только **owner** / суперюзер.`,
    guild,
    fields: [
      field('Роли', mentionList(settings.managerRoleIds), false),
      field('Участники', mentionList(settings.managerUserIds, 'user'), false),
    ],
  });
  const rows = [nav(ownerId, 'managers')];
  if (canEdit) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new RoleSelectMenuBuilder()
          .setCustomId(cid(ownerId, 'addrole'))
          .setPlaceholder('➕ Добавить роль-менеджера')
          .setMinValues(1)
          .setMaxValues(1)
      ),
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId(cid(ownerId, 'adduser'))
          .setPlaceholder('➕ Добавить участника')
          .setMinValues(1)
          .setMaxValues(1)
      )
    );

    const removeOpts = [
      ...(settings.managerRoleIds || []).map((id) => ({
        label: roleMenuLabel(guild, id),
        description: 'Убрать роль',
        value: `role:${id}`,
      })),
      ...(settings.managerUserIds || []).map((id) => ({
        label: userMenuLabel(guild, id),
        description: 'Убрать юзера',
        value: `user:${id}`,
      })),
    ].slice(0, 25);

    if (removeOpts.length) {
      rows.push(
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(cid(ownerId, 'rmmgr'))
            .setPlaceholder('➖ Убрать менеджера')
            .addOptions(removeOpts)
        )
      );
    }
  }
  return { embeds: [embed], components: rows.slice(0, 5) };
}

function rolesLogsPanel(settings, guild, ownerId) {
  const roles = settings.privateRoleIds || [];
  const embed = baseEmbed({
    title: 'Роли и логи',
    description: `${HR}\nКанал логов: \`/rooms logs\` · первичная настройка: \`/setup\``,
    guild,
    fields: [
      field('📜 Логи', channelOr(settings.logChannelId)),
      field('🎛️ Панель', channelOr(settings.panelChannelId)),
      field(
        '🔒 Private-роли',
        roles.length ? roles.map((id) => `<@&${id}>`).join(' · ') : '`всем (не заданы)`',
        false
      ),
    ],
  });

  const rows = [
    nav(ownerId, 'roles'),
    new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder()
        .setCustomId(cid(ownerId, 'privadd'))
        .setPlaceholder('➕ Добавить private-роль')
        .setMinValues(1)
        .setMaxValues(1)
    ),
  ];

  if (roles.length) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(cid(ownerId, 'privrm'))
          .setPlaceholder('➖ Убрать private-роль')
          .addOptions(
            roles.slice(0, 25).map((id) => ({
              label: roleMenuLabel(guild, id),
              value: id,
            }))
          )
      )
    );
  }

  return { embeds: [embed], components: rows };
}

function syncPrivateRolesToGenerators(guildId, privateRoles) {
  for (const gen of getGeneratorsByGuild(guildId).filter((g) => g.mode === 'private')) {
    updateGenerator(gen.id, {
      template: { ...gen.template, allowed_role_ids: privateRoles },
    });
  }
}

async function buildHome(interaction, ownerId) {
  const uid = ownerId || interaction.user.id;
  const settings = getSettings(interaction.guildId) || {};
  const gens = getGeneratorsByGuild(interaction.guildId);
  return {
    embeds: [mainEmbed(interaction.guild, settings, gens)],
    components: [nav(uid, 'home')],
  };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('settings')
    .setDescription('Интерактивная панель настроек Rooms')
    .setDefaultMemberPermissions(require('discord.js').PermissionFlagsBits.ManageGuild),

  parseSettingsCustomId,

  async execute(interaction) {
    if (!canManageBot(interaction)) {
      await interaction.reply({
        content: 'Нет доступа.',
        flags: EPHEMERAL,
      });
      return;
    }
    await interaction.reply({
      ...(await buildHome(interaction, interaction.user.id)),
      flags: EPHEMERAL,
    });
  },

  async handleComponent(interaction) {
    const parsed = parseSettingsCustomId(interaction.customId);
    if (!parsed) {
      if (String(interaction.customId || '').startsWith(`${PREFIX}:`)) {
        await interaction.reply({
          content: 'Это старая панель. Открой новую: `/settings`',
          flags: EPHEMERAL,
        });
        return true;
      }
      return false;
    }

    if (interaction.user.id !== parsed.ownerId) {
      await interaction.reply({
        content: 'это не твоя панель',
        flags: EPHEMERAL,
      });
      return true;
    }

    if (!canManageBot(interaction)) {
      await interaction.reply({
        content: 'Нет доступа.',
        flags: EPHEMERAL,
      });
      return true;
    }

    const { ownerId, rest } = parsed;
    const settings = getSettings(interaction.guildId) || {
      managerRoleIds: [],
      managerUserIds: [],
      privateRoleIds: [],
    };
    const gens = getGeneratorsByGuild(interaction.guildId);
    const guild = interaction.guild;

    if (rest === 'home' || rest === 'gens' || rest === 'managers' || rest === 'roles') {
      await interaction.deferUpdate();
      if (rest === 'home') {
        await interaction.editReply(await buildHome(interaction, ownerId));
      } else if (rest === 'gens') {
        await interaction.editReply(gensPanel(gens, guild, ownerId));
      } else if (rest === 'managers') {
        await interaction.editReply(
          managersPanel(settings, canAssignManagers(interaction), guild, ownerId)
        );
      } else {
        await interaction.editReply(rolesLogsPanel(settings, guild, ownerId));
      }
      return true;
    }

    if (rest === 'genpick' && interaction.isStringSelectMenu()) {
      await interaction.deferUpdate();
      const gen = getGeneratorById(Number(interaction.values[0]));
      if (!gen || gen.guildId !== interaction.guildId) {
        await interaction.editReply({ content: 'Не найден.', embeds: [], components: [] });
        return true;
      }
      await interaction.editReply(genDetail(gen, guild, ownerId));
      return true;
    }

    if (rest.startsWith('genlimit:')) {
      const gid = Number(rest.split(':').pop());
      const gen = getGeneratorById(gid);
      if (!gen || gen.guildId !== interaction.guildId) {
        await interaction.reply({ content: 'Не найден.', flags: EPHEMERAL });
        return true;
      }
      const modal = new ModalBuilder()
        .setCustomId(cid(ownerId, `modal:limit:${gid}`))
        .setTitle(`Лимит #${gid}`)
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('limit')
              .setLabel('Лимит участников (0 = ∞)')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setValue(String(gen.template.user_limit ?? 0))
              .setMinLength(1)
              .setMaxLength(2)
          )
        );
      await interaction.showModal(modal);
      return true;
    }

    if (rest.startsWith('modal:limit:') && interaction.isModalSubmit()) {
      const gid = Number(rest.split(':').pop());
      const gen = getGeneratorById(gid);
      if (!gen || gen.guildId !== interaction.guildId) {
        await interaction.reply({ content: 'Не найден.', flags: EPHEMERAL });
        return true;
      }
      const raw = interaction.fields.getTextInputValue('limit');
      const limit = Math.max(0, Math.min(99, Number.parseInt(raw, 10) || 0));
      const updated = updateGenerator(gid, { template: { user_limit: limit } });
      await interaction.reply({ ...genDetail(updated, guild, ownerId), flags: EPHEMERAL });
      return true;
    }

    if (rest.startsWith('genreset:')) {
      await interaction.deferUpdate();
      const gid = Number(rest.split(':').pop());
      const gen = getGeneratorById(gid);
      if (!gen || gen.guildId !== interaction.guildId) return true;
      const updated = updateGenerator(gid, { replaceTemplate: true, template: {} });
      await interaction.editReply(genDetail(updated, guild, ownerId));
      return true;
    }

    if (rest.startsWith('gentogglelock:')) {
      await interaction.deferUpdate();
      const gid = Number(rest.split(':').pop());
      const gen = getGeneratorById(gid);
      if (!gen || gen.guildId !== interaction.guildId) return true;
      const updated = updateGenerator(gid, {
        template: { locked: !gen.template.locked },
      });
      await interaction.editReply(genDetail(updated, guild, ownerId));
      return true;
    }

    if (rest.startsWith('gentogglepanel:')) {
      await interaction.deferUpdate();
      const gid = Number(rest.split(':').pop());
      const gen = getGeneratorById(gid);
      if (!gen || gen.guildId !== interaction.guildId) return true;
      const updated = updateGenerator(gid, {
        template: { owner_panel: !gen.template.owner_panel },
      });
      await interaction.editReply(genDetail(updated, guild, ownerId));
      return true;
    }

    if (rest === 'privadd' && interaction.isRoleSelectMenu()) {
      await interaction.deferUpdate();
      const roleId = interaction.values[0];
      const next = [...new Set([...(settings.privateRoleIds || []), roleId])];
      const s = saveSettings(interaction.guildId, { privateRoleIds: next });
      syncPrivateRolesToGenerators(interaction.guildId, next);
      await interaction.editReply(rolesLogsPanel(s, guild, ownerId));
      return true;
    }

    if (rest === 'privrm' && interaction.isStringSelectMenu()) {
      await interaction.deferUpdate();
      const next = (settings.privateRoleIds || []).filter((r) => r !== interaction.values[0]);
      const s = saveSettings(interaction.guildId, { privateRoleIds: next });
      syncPrivateRolesToGenerators(interaction.guildId, next);
      await interaction.editReply(rolesLogsPanel(s, guild, ownerId));
      return true;
    }

    if (rest === 'addrole' || rest === 'adduser' || rest === 'rmmgr') {
      if (!canAssignManagers(interaction)) {
        await interaction.reply({
          content: 'Только owner/суперюзер меняет менеджеров.',
          flags: EPHEMERAL,
        });
        return true;
      }

      await interaction.deferUpdate();

      if (rest === 'addrole' && interaction.isRoleSelectMenu()) {
        const roleId = interaction.values[0];
        const next = [...new Set([...(settings.managerRoleIds || []), roleId])];
        const s = saveSettings(interaction.guildId, { managerRoleIds: next });
        await interaction.editReply(managersPanel(s, true, guild, ownerId));
        return true;
      }

      if (rest === 'adduser' && interaction.isUserSelectMenu()) {
        const userId = interaction.values[0];
        const next = [...new Set([...(settings.managerUserIds || []), userId])];
        const s = saveSettings(interaction.guildId, { managerUserIds: next });
        await interaction.editReply(managersPanel(s, true, guild, ownerId));
        return true;
      }

      if (rest === 'rmmgr' && interaction.isStringSelectMenu()) {
        const value = interaction.values[0];
        let s = settings;
        if (value.startsWith('role:')) {
          const roleId = value.slice(5);
          s = saveSettings(interaction.guildId, {
            managerRoleIds: (settings.managerRoleIds || []).filter((r) => r !== roleId),
          });
        } else if (value.startsWith('user:')) {
          const userId = value.slice(5);
          s = saveSettings(interaction.guildId, {
            managerUserIds: (settings.managerUserIds || []).filter((r) => r !== userId),
          });
        }
        await interaction.editReply(managersPanel(s, true, guild, ownerId));
        return true;
      }
    }

    return true;
  },
};
