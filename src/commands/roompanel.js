const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { prepareRoomsAdmin, dispatchRoomsSubcommand } = require('./rooms');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('roompanel')
    .setDescription('Перепостить hub-панель приваток (то же, что /rooms panel)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const ctx = await prepareRoomsAdmin(interaction);
    if (!ctx) return;
    await dispatchRoomsSubcommand(interaction, ctx.guild, ctx.me, null, 'panel');
  },
};