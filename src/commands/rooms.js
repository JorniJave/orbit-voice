const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  MessageFlags,
  OAuth2Scopes,
  VideoQualityMode,
} = require('discord.js');
const {
  getSettings,
  saveSettings,
  addGenerator,
  getGeneratorById,
  getGeneratorByTrigger,
  getGeneratorsByGuild,
  getRoomsByGuild,
  updateGenerator,
  removeGenerator,
  normalizeTemplate,
} = require('../db');
const { ensureHubPanel } = require('../rooms/hub');
const { cleanupGuild } = require('../rooms/cleanup');
const { ensurePresets, PRESETS, templateFromPreset } = require('../rooms/presets');
const {
  categoryOverwrites,
  triggerOverwrites,
  botOnlyTextOverwrites,
  serializeOverwrites,
  applyStaffOverwrites,
} = require('../util/channelPerms');
const { canManageBot } = require('../util/access');

const REQUIRED = [
  { bit: PermissionFlagsBits.ManageChannels, label: 'Управление каналами' },
  { bit: PermissionFlagsBits.ManageRoles, label: 'Управление ролями' },
  { bit: PermissionFlagsBits.MoveMembers, label: 'Перемещать участников' },
  { bit: PermissionFlagsBits.Connect, label: 'Подключаться' },
  { bit: PermissionFlagsBits.SendMessages, label: 'Отправлять сообщения' },
  { bit: PermissionFlagsBits.EmbedLinks, label: 'Встраивать ссылки' },
];

const { REGION_CHOICES } = require('../rooms/regions');

function missingPermLabels(me) {
  return REQUIRED.filter(({ bit }) => !me.permissions.has(bit)).map(({ label }) => label);
}

function videoQualityLabel(mode) {
  if (mode === VideoQualityMode.Full || mode === 2) return 'full (720p)';
  if (mode === VideoQualityMode.Auto || mode === 1) return 'auto';
  return '—';
}

function formatGenerator(g) {
  const t = g.template;
  const roles =
    t.allowed_role_ids?.length > 0
      ? t.allowed_role_ids.map((id) => `<@&${id}>`).join(', ')
      : 'все';
  return [
    `**#${g.id}** · \`${g.mode}\` · триггер <#${g.triggerChannelId}>`,
    `категория: ${g.targetCategoryId ? `<#${g.targetCategoryId}>` : 'как у триггера'}`,
    `имя: \`${t.name_pattern}\` · лимит: **${t.user_limit || '∞'}** · lock: ${t.locked} · panel: ${t.owner_panel}`,
    `text-in-voice: ${t.text_in_voice} · panel-in-channel: ${t.send_panel_in_channel} · one-per-user: ${t.one_per_user}`,
    `bitrate: ${t.bitrate || '—'} · region: ${t.rtc_region || 'auto'} · video: ${videoQualityLabel(t.video_quality_mode)}`,
    `роли доступа (soft-lock): ${roles}`,
  ].join('\n');
}

async function syncTriggerSoftLock(guild, me, generator) {
  const trigger = await guild.channels.fetch(generator.triggerChannelId).catch(() => null);
  if (!trigger?.isVoiceBased()) return false;
  await trigger.permissionOverwrites
    .set(triggerOverwrites(guild, me.id, generator.template.allowed_role_ids || []))
    .catch(() => null);
  return true;
}

async function syncStaffRooms(guild, roleIds) {
  let applied = 0;
  let missing = 0;
  let failed = 0;
  for (const room of getRoomsByGuild(guild.id)) {
    const channel = await guild.channels.fetch(room.channelId).catch(() => null);
    if (!channel) {
      missing += 1;
      continue;
    }
    const ok = await applyStaffOverwrites(channel, roleIds);
    if (ok) applied += 1;
    else failed += 1;
  }
  return { applied, missing, failed };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('rooms')
    .setDescription('Приватные комнаты и поиск команды')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sc) =>
      sc
        .setName('setup')
        .setDescription('Создать категорию приваток, панель и логи (алиас: /setup)')
        .addBooleanOption((o) =>
          o.setName('reset').setDescription('Пересоздать с нуля').setRequired(false)
        )
    )
    .addSubcommand((sc) =>
      sc
        .setName('panel')
        .setDescription('Перепостить hub-панель приваток (алиас: /roompanel)')
    )
    .addSubcommand((sc) =>
      sc
        .setName('logs')
        .setDescription('Указать канал логов')
        .addChannelOption((o) =>
          o
            .setName('channel')
            .setDescription('Текстовый канал')
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true)
        )
    )
    .addSubcommand((sc) =>
      sc
        .setName('info')
        .setDescription('Показать конфиг генератора для триггер-канала')
        .addChannelOption((o) =>
          o
            .setName('channel')
            .setDescription('Триггер voice')
            .addChannelTypes(ChannelType.GuildVoice)
            .setRequired(true)
        )
    )
    .addSubcommand((sc) =>
      sc
        .setName('cleanup')
        .setDescription('Удалить пустые tracked-комнаты и orphan VC в категориях генераторов')
    )
    .addSubcommand((sc) =>
      sc
        .setName('presets')
        .setDescription('Создать триггеры Приватка, 2x2, 5x5 и duel')
        .addChannelOption((o) =>
          o
            .setName('category')
            .setDescription('Категория (иначе из /setup или /rooms setup)')
            .addChannelTypes(ChannelType.GuildCategory)
            .setRequired(false)
        )
    )
    .addSubcommandGroup((group) =>
      group
        .setName('roles')
        .setDescription('Роли доступа к private-триггерам')
        .addSubcommand((sc) =>
          sc
            .setName('add')
            .setDescription('Добавить роль')
            .addRoleOption((o) => o.setName('role').setDescription('Роль').setRequired(true))
        )
        .addSubcommand((sc) =>
          sc
            .setName('remove')
            .setDescription('Убрать роль')
            .addRoleOption((o) => o.setName('role').setDescription('Роль').setRequired(true))
        )
        .addSubcommand((sc) => sc.setName('list').setDescription('Список ролей'))
    )
    .addSubcommand((sc)=>sc.setName('unverified')
      .setDescription('Запрет входа и просмотра по роли. Без параметров — текущая роль и повторная синхронизация')
      .addRoleOption(o=>o.setName('role').setDescription('Роль неверифицированных участников'))
      .addBooleanOption(o=>o.setName('clear').setDescription('Снять ограничение')))
    .addSubcommandGroup((group) =>
      group
        .setName('staff')
        .setDescription('Роли стаффа с доступом в закрытые комнаты')
        .addSubcommand((sc) =>
          sc
            .setName('add')
            .setDescription('Добавить стафф-роль')
            .addRoleOption((o) => o.setName('role').setDescription('Роль').setRequired(true))
        )
        .addSubcommand((sc) =>
          sc
            .setName('remove')
            .setDescription('Убрать стафф-роль')
            .addRoleOption((o) => o.setName('role').setDescription('Роль').setRequired(true))
        )
        .addSubcommand((sc) => sc.setName('list').setDescription('Список стафф-ролей'))
    )
    .addSubcommandGroup((group) =>
      group
        .setName('generator')
        .setDescription('Корневые войсы / шаблоны создания')
        .addSubcommand((sc) =>
          sc
            .setName('add')
            .setDescription('Привязать корневой voice как генератор')
            .addChannelOption((o) =>
              o
                .setName('channel')
                .setDescription('Корневой voice (Создать …)')
                .addChannelTypes(ChannelType.GuildVoice)
                .setRequired(true)
            )
            .addStringOption((o) =>
              o
                .setName('mode')
                .setDescription('Режим (необязателен, если указан preset)')
                .setRequired(false)
                .addChoices(
                  { name: 'private (панель + prefs)', value: 'private' },
                  { name: 'template (LFG / авто-рег)', value: 'template' }
                )
            )
            .addStringOption((o) =>
              o
                .setName('preset')
                .setDescription('Пресет: перекрывает mode, limit и name_pattern')
                .setRequired(false)
                .addChoices(
                  { name: 'Приватка', value: 'private' },
                  { name: '2x2', value: '2x2' },
                  { name: '5x5', value: '5x5' },
                  { name: 'duel', value: 'orbit' }
                )
            )
            .addChannelOption((o) =>
              o
                .setName('category')
                .setDescription('Куда создавать комнаты')
                .addChannelTypes(ChannelType.GuildCategory)
                .setRequired(false)
            )
            .addIntegerOption((o) =>
              o
                .setName('limit')
                .setDescription('Лимит участников (0 = без лимита)')
                .setMinValue(0)
                .setMaxValue(99)
                .setRequired(false)
            )
            .addStringOption((o) =>
              o
                .setName('name_pattern')
                .setDescription('Паттерн имени, напр. Faceit * {user}')
                .setRequired(false)
            )
        )
        .addSubcommand((sc) =>
          sc
            .setName('edit')
            .setDescription('Изменить шаблон генератора')
            .addIntegerOption((o) =>
              o.setName('id').setDescription('ID генератора').setRequired(true)
            )
            .addIntegerOption((o) =>
              o.setName('limit').setDescription('Лимит 0–99').setMinValue(0).setMaxValue(99)
            )
            .addStringOption((o) => o.setName('name_pattern').setDescription('Паттерн имени'))
            .addBooleanOption((o) => o.setName('locked').setDescription('Закрыта по умолчанию'))
            .addBooleanOption((o) => o.setName('hidden').setDescription('Скрыта по умолчанию'))
            .addBooleanOption((o) =>
              o.setName('text_in_voice').setDescription('Писать в чат войса')
            )
            .addBooleanOption((o) =>
              o.setName('owner_panel').setDescription('Панель владельца')
            )
            .addBooleanOption((o) =>
              o
                .setName('send_panel_in_channel')
                .setDescription('Панель в чате войса (text-in-voice)')
            )
            .addBooleanOption((o) =>
              o.setName('one_per_user').setDescription('Одна комната на пользователя')
            )
            .addIntegerOption((o) =>
              o.setName('bitrate').setDescription('Битрейт').setMinValue(8000).setMaxValue(384000)
            )
            .addStringOption((o) =>
              o
                .setName('region')
                .setDescription('RTC-регион войса')
                .addChoices(...REGION_CHOICES)
            )
            .addStringOption((o) =>
              o
                .setName('video_quality')
                .setDescription('Качество камеры')
                .addChoices(
                  { name: 'Auto', value: 'auto' },
                  { name: 'Full (720p)', value: 'full' }
                )
            )
            .addChannelOption((o) =>
              o
                .setName('category')
                .setDescription('Целевая категория')
                .addChannelTypes(ChannelType.GuildCategory)
            )
            .addRoleOption((o) =>
              o.setName('add_role').setDescription('Добавить роль доступа к триггеру')
            )
            .addRoleOption((o) =>
              o.setName('remove_role').setDescription('Убрать роль доступа')
            )
            .addBooleanOption((o) =>
              o
                .setName('reset_template')
                .setDescription('Сбросить шаблон к дефолту режима (категория/триггер сохраняются)')
            )
        )
        .addSubcommand((sc) =>
          sc
            .setName('clone-perms')
            .setDescription('Скопировать пермы с эталонного voice в шаблон')
            .addIntegerOption((o) =>
              o.setName('id').setDescription('ID генератора').setRequired(true)
            )
            .addChannelOption((o) =>
              o
                .setName('source')
                .setDescription('Эталонный voice')
                .addChannelTypes(ChannelType.GuildVoice)
                .setRequired(true)
            )
        )
        .addSubcommand((sc) => sc.setName('list').setDescription('Список генераторов'))
        .addSubcommand((sc) =>
          sc
            .setName('remove')
            .setDescription('Удалить генератор')
            .addIntegerOption((o) =>
              o.setName('id').setDescription('ID генератора').setRequired(true)
            )
        )
    ),

  async execute(interaction) {
    const ctx = await prepareRoomsAdmin(interaction);
    if (!ctx) return;
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();
    await dispatchRoomsSubcommand(interaction, ctx.guild, ctx.me, group, sub);
  },

  prepareRoomsAdmin,
  dispatchRoomsSubcommand,
};

async function prepareRoomsAdmin(interaction) {
  if (!canManageBot(interaction)) {
    await interaction.reply({
      content:
        'Недостаточно прав. Нужны Manage Guild, владелец сервера или роль/пользователь из менеджеров.',
      flags: MessageFlags.Ephemeral,
    });
    return null;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const me = guild.members.me;
  if (!me) {
    await interaction.editReply('Бот не найден на сервере. Перепригласите.');
    return null;
  }

  return { guild, me };
}

async function dispatchRoomsSubcommand(interaction, guild, me, group, sub) {
    if (sub === 'setup') {
      const missing = missingPermLabels(me);
      if (missing.length) {
        const inviteUrl = interaction.client.generateInvite({
          scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands],
          permissions: [PermissionFlagsBits.Administrator],
        });
        await interaction.editReply(
          `Не хватает прав:\n${missing.map((l) => `• ${l}`).join('\n')}\n\n${inviteUrl}`
        );
        return;
      }

      const reset = interaction.options.getBoolean('reset') || false;
      const existing = getSettings(guild.id);

      if (existing?.categoryId && !reset) {
        const cat = await guild.channels.fetch(existing.categoryId).catch(() => null);
        if (cat) {
          await ensureHubPanel(guild);
          await interaction.editReply(
            [
              'Уже настроено. Панель обновлена.',
              `Категория: ${cat}`,
              `Панель: ${existing.panelChannelId ? `<#${existing.panelChannelId}>` : '—'}`,
              `Логи: ${existing.logChannelId ? `<#${existing.logChannelId}>` : '—'}`,
              '',
              'Добавьте генераторы: `/rooms generator add`',
              'Полный сброс: `/setup reset:True` или `/rooms setup reset:True`',
            ].join('\n')
          );
          return;
        }
      }

      const category = await guild.channels.create({
        name: 'Приватные комнаты',
        type: ChannelType.GuildCategory,
        permissionOverwrites: categoryOverwrites(guild, me.id),
      });

      const privateTrigger = await guild.channels.create({
        name: '・Создать',
        type: ChannelType.GuildVoice,
        parent: category.id,
        userLimit: 1,
        permissionOverwrites: triggerOverwrites(guild, me.id, existing?.privateRoleIds || []),
      });

      const panelChannel = await guild.channels.create({
        name: 'настроить',
        type: ChannelType.GuildText,
        parent: category.id,
        permissionOverwrites: botOnlyTextOverwrites(guild, me.id),
      });

      const logChannel = await guild.channels.create({
        name: 'room-logs',
        type: ChannelType.GuildText,
        parent: category.id,
        permissionOverwrites: botOnlyTextOverwrites(guild, me.id),
      });

      saveSettings(guild.id, {
        categoryId: category.id,
        panelChannelId: panelChannel.id,
        panelMessageId: null,
        logChannelId: logChannel.id,
        privateRoleIds: existing?.privateRoleIds || [],
      });

      addGenerator({
        guildId: guild.id,
        triggerChannelId: privateTrigger.id,
        mode: 'private',
        targetCategoryId: category.id,
        template: normalizeTemplate(
          {
            name_pattern: 'Комната {user}',
            user_limit: 0,
            locked: true,
            owner_panel: true,
            one_per_user: true,
            text_in_voice: true,
            allowed_role_ids: existing?.privateRoleIds || [],
          },
          'private'
        ),
      });

      await ensureHubPanel(guild);

      await interaction.editReply(
        [
          'Готово.',
          `Категория: ${category}`,
          `Приват-триггер: ${privateTrigger}`,
          `Панель: ${panelChannel}`,
          `Логи: ${logChannel}`,
          '',
          'LFG: `/rooms generator add channel:#Создать-Faceit mode:template category:#Faceit limit:5 name_pattern:Faceit * {user}`',
        ].join('\n')
      );
      return;
    }

    if (sub === 'panel') {
      const msg = await ensureHubPanel(guild);
      if (!msg) {
        await interaction.editReply('Сначала выполните `/setup` (или `/rooms setup`).');
        return;
      }
      await interaction.editReply(`Панель: ${msg.url}`);
      return;
    }

    if (sub === 'logs') {
      const channel = interaction.options.getChannel('channel', true);
      saveSettings(guild.id, { logChannelId: channel.id });
      await interaction.editReply(`Логи: ${channel}`);
      return;
    }

    if (sub === 'info') {
      const channel = interaction.options.getChannel('channel', true);
      const gen = getGeneratorByTrigger(channel.id);
      if (!gen || gen.guildId !== guild.id) {
        await interaction.editReply(`Канал ${channel} не привязан как генератор.`);
        return;
      }
      await interaction.editReply(formatGenerator(gen));
      return;
    }

    if (sub === 'cleanup') {
      const result = await cleanupGuild(interaction.client, guild);
      await interaction.editReply(
        [
          'Cleanup завершён.',
          `• Пустые tracked: **${result.deletedTracked}**`,
          `• Orphan empty VC: **${result.deletedOrphans}**`,
          `• Записи без канала: **${result.clearedMissing}**`,
        ].join('\n')
      );
      return;
    }

    if (sub === 'presets') {
      const missing = missingPermLabels(me);
      if (missing.length) {
        await interaction.editReply(
          `Не хватает прав:\n${missing.map((l) => `• ${l}`).join('\n')}`
        );
        return;
      }

      const category = interaction.options.getChannel('category');
      const result = await ensurePresets(guild, {
        categoryId: category?.id || null,
        me,
      });
      if (!result.ok) {
        await interaction.editReply(
          'Нет категории. Выполните `/setup` или передайте category.'
        );
        return;
      }

      const lines = ['Пресеты:'];
      for (const item of result.created) {
        lines.push(`• создан ${item.name} → <#${item.channelId}> · gen #${item.generatorId}`);
      }
      for (const item of result.linked) {
        lines.push(`• привязан ${item.name} → <#${item.channelId}> · gen #${item.generatorId}`);
      }
      for (const item of result.skipped) {
        lines.push(`• уже есть ${item.name} → <#${item.channelId}>`);
      }
      for (const item of result.errors) {
        lines.push(`• ошибка ${item.name}: ${item.message}`);
      }
      await interaction.editReply(lines.join('\n').slice(0, 4000));
      return;
    }

    if (group === 'roles') {
      const settings = getSettings(guild.id) || saveSettings(guild.id, {});
      let roles = [...(settings.privateRoleIds || [])];

      if (sub === 'list') {
        await interaction.editReply(
          roles.length ? roles.map((id) => `• <@&${id}>`).join('\n') : 'Роли не заданы (доступ всем).'
        );
        return;
      }

      const role = interaction.options.getRole('role', true);
      if (sub === 'add') {
        if (!roles.includes(role.id)) roles.push(role.id);
      } else if (sub === 'remove') {
        roles = roles.filter((id) => id !== role.id);
      }
      saveSettings(guild.id, { privateRoleIds: roles });

      for (const gen of getGeneratorsByGuild(guild.id).filter((g) => g.mode === 'private')) {
        const updated = updateGenerator(gen.id, {
          template: { ...gen.template, allowed_role_ids: roles },
        });
        await syncTriggerSoftLock(guild, me, updated);
      }

      await interaction.editReply(
        roles.length
          ? `Роли private: ${roles.map((id) => `<@&${id}>`).join(', ')}`
          : 'Роли сброшены — private-триггеры открыты всем.'
      );
      return;
    }

    if (sub === 'unverified') {
      const old=getSettings(guild.id)?.unverifiedRoleId;
      const role=interaction.options.getRole('role');
      const clear=interaction.options.getBoolean('clear');
      if((role && clear) || role?.id===guild.id || role?.managed)
        return interaction.editReply('Выберите одну обычную роль или только clear.');
      const unverifiedRoleId=clear ? null : role?.id || old || null;
      if (clear || role) saveSettings(guild.id,{unverifiedRoleId});
      const errors=await require('../rooms/verification').syncVerification(guild,old);
      const msg=unverifiedRoleId ? 'Вход и просмотр комнат и триггеров запрещены для <@&'+unverifiedRoleId+'>.' : 'Запрет по роли отключён.';
      return interaction.editReply(msg+(errors?' Ошибок синхронизации: '+errors:''));
    }

    if (group === 'staff') {
      const settings = getSettings(guild.id) || saveSettings(guild.id, {});
      let roles = [...(settings.staffRoleIds || [])];

      if (sub === 'list') {
        await interaction.editReply(
          roles.length
            ? roles.map((id) => `• <@&${id}>`).join('\n')
            : 'Стафф-роли не заданы.'
        );
        return;
      }

      const role = interaction.options.getRole('role', true);
      if (sub === 'add') {
        if (!roles.includes(role.id)) roles.push(role.id);
      } else if (sub === 'remove') {
        roles = roles.filter((id) => id !== role.id);
      }
      saveSettings(guild.id, { staffRoleIds: roles });
      const sync = await syncStaffRooms(guild, roles);
      const list = roles.length ? roles.map((id) => `<@&${id}>`).join(', ') : 'пусто';
      await interaction.editReply(
        `Стафф: ${list}\nКомнаты: обновлено ${sync.applied}, канал не найден ${sync.missing}, ошибок ${sync.failed}.`
      );
      return;
    }

    if (group === 'generator') {
      if (sub === 'list') {
        const list = getGeneratorsByGuild(guild.id);
        if (!list.length) {
          await interaction.editReply('Генераторов нет. `/rooms generator add` или `/setup`.');
          return;
        }
        await interaction.editReply(list.map(formatGenerator).join('\n\n').slice(0, 4000));
        return;
      }

      if (sub === 'add') {
        const channel = interaction.options.getChannel('channel', true);
        const presetKey = interaction.options.getString('preset');
        const preset = presetKey ? PRESETS[presetKey] : null;
        const modeExplicit = interaction.options.getString('mode');
        const category = interaction.options.getChannel('category');
        const limitExplicit = interaction.options.getInteger('limit');
        const nameExplicit = interaction.options.getString('name_pattern');

        if (presetKey && !preset) {
          await interaction.editReply('Неизвестный preset.');
          return;
        }
        if (!modeExplicit && !preset) {
          await interaction.editReply('Укажите mode или preset.');
          return;
        }

        const mode = modeExplicit || preset.mode;
        const settings = getSettings(guild.id);
        const template = preset
          ? templateFromPreset(preset, {
              privateRoleIds: settings?.privateRoleIds || [],
              mode,
              userLimit: limitExplicit,
              namePattern: nameExplicit,
            })
          : normalizeTemplate(
              {
                name_pattern:
                  nameExplicit ||
                  (mode === 'private'
                    ? 'Комната {user}'
                    : `${channel.name.replace(/^создать\s*/i, '').trim() || 'Room'} * {user}`),
                user_limit: limitExplicit ?? (mode === 'private' ? 0 : 5),
                locked: mode === 'private',
                owner_panel: mode === 'private',
                one_per_user: mode === 'private',
                text_in_voice: true,
                allowed_role_ids: mode === 'private' ? settings?.privateRoleIds || [] : [],
              },
              mode
            );

        try {
          const gen = addGenerator({
            guildId: guild.id,
            triggerChannelId: channel.id,
            mode,
            targetCategoryId: category?.id || channel.parentId || settings?.categoryId || null,
            template,
          });

          if (mode === 'private' && (settings?.privateRoleIds || []).length) {
            await syncTriggerSoftLock(guild, me, gen);
          }

          await require('../rooms/verification').applyVerification(channel);
          if (channel.userLimit !== 1) {
            await channel.setUserLimit(1).catch(() => null);
          }

          await interaction.editReply(`Генератор создан:\n${formatGenerator(gen)}`);
        } catch (err) {
          if (String(err.message || err).includes('UNIQUE')) {
            await interaction.editReply('Этот voice уже привязан как генератор.');
            return;
          }
          throw err;
        }
        return;
      }

      if (sub === 'edit') {
        const id = interaction.options.getInteger('id', true);
        const gen = getGeneratorById(id);
        if (!gen || gen.guildId !== guild.id) {
          await interaction.editReply('Генератор не найден.');
          return;
        }

        const resetTemplate = interaction.options.getBoolean('reset_template');
        const category = interaction.options.getChannel('category');

        if (resetTemplate) {
          const updated = updateGenerator(id, {
            replaceTemplate: true,
            template: {},
            targetCategoryId: category ? category.id : undefined,
          });
          await interaction.editReply(`Шаблон сброшен:\n${formatGenerator(updated)}`);
          return;
        }

        const patch = { ...gen.template };
        const limit = interaction.options.getInteger('limit');
        const namePattern = interaction.options.getString('name_pattern');
        const locked = interaction.options.getBoolean('locked');
        const hidden = interaction.options.getBoolean('hidden');
        const textInVoice = interaction.options.getBoolean('text_in_voice');
        const ownerPanel = interaction.options.getBoolean('owner_panel');
        const sendPanelInChannel = interaction.options.getBoolean('send_panel_in_channel');
        const onePerUser = interaction.options.getBoolean('one_per_user');
        const bitrate = interaction.options.getInteger('bitrate');
        const region = interaction.options.getString('region');
        const videoQuality = interaction.options.getString('video_quality');
        const addRole = interaction.options.getRole('add_role');
        const removeRole = interaction.options.getRole('remove_role');
        let rolesChanged = false;

        if (limit != null) patch.user_limit = limit;
        if (namePattern) {
          const key = namePattern.trim().toLowerCase();
          if (key === 'default' || key === 'reset') {
            patch.name_pattern = normalizeTemplate({}, gen.mode).name_pattern;
          } else {
            patch.name_pattern = namePattern;
          }
        }
        if (locked != null) patch.locked = locked;
        if (hidden != null) patch.hidden = hidden;
        if (textInVoice != null) patch.text_in_voice = textInVoice;
        if (ownerPanel != null) patch.owner_panel = ownerPanel;
        if (sendPanelInChannel != null) patch.send_panel_in_channel = sendPanelInChannel;
        if (onePerUser != null) patch.one_per_user = onePerUser;
        if (bitrate != null) patch.bitrate = bitrate;
        if (region != null) {
          patch.rtc_region = region === 'auto' ? null : region;
        }
        if (videoQuality != null) {
          patch.video_quality_mode =
            videoQuality === 'full' ? VideoQualityMode.Full : VideoQualityMode.Auto;
        }
        if (addRole) {
          patch.allowed_role_ids = [...new Set([...(patch.allowed_role_ids || []), addRole.id])];
          rolesChanged = true;
        }
        if (removeRole) {
          patch.allowed_role_ids = (patch.allowed_role_ids || []).filter((r) => r !== removeRole.id);
          rolesChanged = true;
        }

        const updated = updateGenerator(id, {
          template: patch,
          targetCategoryId: category ? category.id : undefined,
        });

        // Soft-lock: sync trigger Connect overwrites when allowed_role_ids change.
        if (rolesChanged) {
          await syncTriggerSoftLock(guild, me, updated);
        }

        await interaction.editReply(`Обновлено:\n${formatGenerator(updated)}`);
        return;
      }

      if (sub === 'clone-perms') {
        const id = interaction.options.getInteger('id', true);
        const source = interaction.options.getChannel('source', true);
        const gen = getGeneratorById(id);
        if (!gen || gen.guildId !== guild.id) {
          await interaction.editReply('Генератор не найден.');
          return;
        }
        const preset = serializeOverwrites(source);
        const updated = updateGenerator(id, {
          template: { ...gen.template, permission_preset: preset },
        });
        await interaction.editReply(
          `Пермы скопированы с ${source} (${preset.length} overwrite).\n${formatGenerator(updated)}`
        );
        return;
      }

      if (sub === 'remove') {
        const id = interaction.options.getInteger('id', true);
        const gen = getGeneratorById(id);
        if (!gen || gen.guildId !== guild.id) {
          await interaction.editReply('Генератор не найден.');
          return;
        }
        removeGenerator(id, guild.id);
        await interaction.editReply(`Генератор #${id} удалён. Триггер-канал не тронут.`);
        return;
      }
    }

    await interaction.editReply('Неизвестная команда.');
}
