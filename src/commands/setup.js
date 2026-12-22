const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { prepareRoomsAdmin, dispatchRoomsSubcommand } = require('./rooms');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Создать категорию приваток, панель и логи (то же, что /rooms setup)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addBooleanOption((o) =>
      o.setName('reset').setDescription('Пересоздать с нуля').setRequired(false)
    ),

  async execute(interaction) {
    const ctx = await prepareRoomsAdmin(interaction);
    if (!ctx) return;
    await dispatchRoomsSubcommand(interaction, ctx.guild, ctx.me, null, 'setup');
  },
};