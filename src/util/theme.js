const { EmbedBuilder } = require('discord.js');
const { baseEmbed, field, HR, THEME } = require('./panelUi');

const palette = {
  ink: 0x1c1428,
  rose: THEME.color,
  champagne: 0xc4b5fd,
  sage: 0x8fad9a,
  ember: 0xc47a5a,
  mist: 0x9a8f96,
  danger: 0xb85c5c,
};

const brand = {
  name: THEME.name,
  mark: THEME.accent,
};

function stamp(embed) {
  return embed.setFooter({ text: `${brand.mark}  ${brand.name}` }).setTimestamp();
}

function hubEmbed(guild) {
  return baseEmbed({
    title: 'Ваша комната',
    description: [
      HR,
      'Панель в чате **вашего войса** — настройки без слэш-команд.',
      'Faceit / Premier elo, регион, статус канала и качество — одним нажатием.',
    ].join('\n'),
    guild,
    fields: [
      field(
        'Пространство',
        [
          '`Закрыть` / `Открыть` — вход',
          '`Скрыть` / `Показать` — видимость',
          '`Лимит` · `Название`',
        ].join('\n')
      ),
      field(
        'LFG / стак',
        [
          '`Elo / Режим` — Faceit & Premier',
          '`Регион` — RTC сервер',
          '`Статус` — строка под каналом',
          '`Качество` — bitrate 64–256',
        ].join('\n')
      ),
      field(
        'Люди',
        [
          '`Кик` · `Передать`',
          '`Доступ +` / `Доступ −`',
        ].join('\n')
      ),
      field('Опасное', '`Удалить` — закрыть комнату', false),
    ],
  });
}

/** Short frost/crimson confirmation for hub ephemeral replies. */
function hubConfirmEmbed({ title, body, guild }) {
  return new EmbedBuilder()
    .setColor(palette.ember)
    .setAuthor({ name: `${brand.mark}  ${brand.name}` })
    .setTitle(`❄  ${title}`)
    .setDescription([HR, String(body || '—')].join('\n'))
    .setTimestamp(new Date())
    .setFooter(
      guild
        ? { text: guild.name, iconURL: guild.iconURL({ size: 64 }) || undefined }
        : { text: brand.name }
    );
}

function noAccessDmEmbed(guildName) {
  return baseEmbed({
    title: 'Нет доступа',
    description: [
      HR,
      'У вас нет роли для создания этой комнаты.',
      guildName ? `Сервер · **${guildName}**` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  });
}

module.exports = {
  palette,
  brand,
  stamp,
  hubEmbed,
  hubConfirmEmbed,
  noAccessDmEmbed,
  EmbedBuilder,
};
