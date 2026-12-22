const { MessageFlags } = require('discord.js');
const { handlePanelInteraction, parsePanelCustomId } = require('../rooms/panel');
const {
  handleComponent: handleSettingsComponent,
  parseSettingsCustomId,
} = require('../commands/settings');

const IGNORE_CODES = new Set([10062, 40060]);

function isExpiredInteraction(error) {
  return IGNORE_CODES.has(error?.code) || IGNORE_CODES.has(error?.rawError?.code);
}

function errorMessage(error) {
  if (error?.code === 50013) {
    return [
      'Не хватает прав бота (Missing Permissions).',
      'Выдайте: Управление каналами, Управление ролями, Перемещать участников',
      'и поднимите роль бота выше остальных.',
    ].join(' ');
  }
  return 'Произошла ошибка при обработке.';
}

async function handleInteractionCreate(interaction, commands) {
  try {
    if (interaction.isChatInputCommand()) {
      const command = commands.get(interaction.commandName);
      if (!command) return;
      await command.execute(interaction);
      return;
    }

    if (
      interaction.isButton() ||
      interaction.isStringSelectMenu() ||
      interaction.isUserSelectMenu() ||
      interaction.isRoleSelectMenu() ||
      interaction.isModalSubmit()
    ) {
      if (parseSettingsCustomId(interaction.customId)) {
        await handleSettingsComponent(interaction);
        return;
      }
      if (parsePanelCustomId(interaction.customId)) {
        await handlePanelInteraction(interaction);
      }
    }
  } catch (error) {
    if (isExpiredInteraction(error)) return;
    console.error(
      'Interaction error:',
      error?.code || '',
      error?.message || error,
      error?.stack || ''
    );
    const bits = [];
    if (error?.code) bits.push(`код \`${error.code}\``);
    if (error?.message) bits.push(String(error.message).slice(0, 160));
    const detail = bits.length ? `\n${bits.join(' · ')}` : '';
    const payload = {
      content: `${errorMessage(error)}${detail}`,
      flags: MessageFlags.Ephemeral,
    };
    try {
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(payload);
      } else if (interaction.isRepliable?.() !== false) {
        await interaction.reply(payload);
      }
    } catch (replyErr) {
      if (!isExpiredInteraction(replyErr)) {
        console.error('Interaction reply failed:', replyErr?.message || replyErr, replyErr?.stack);
      }
    }
  }
}

module.exports = { handleInteractionCreate };
