const { REST, Routes } = require('discord.js');
const fs = require('fs');
const path = require('path');
const config = require('./config');

const commands = [];
const commandsPath = path.join(__dirname, 'commands');
for (const file of fs.readdirSync(commandsPath).filter((f) => f.endsWith('.js'))) {
  const command = require(path.join(commandsPath, file));
  if (!command?.data?.toJSON) continue;
  commands.push(command.data.toJSON());
}

function guildIdsToClear(primary) {
  const ids = new Set();
  if (primary) ids.add(String(primary));
  for (const part of String(process.env.CLEAR_GUILD_IDS || '').split(',')) {
    const id = part.trim();
    if (/^\d{17,20}$/.test(id)) ids.add(id);
  }
  return [...ids];
}

const rest = new REST({ version: '10' }).setToken(config.token);

(async () => {
  try {
    console.log(`Registering ${commands.length} command(s)...`);
    const guildId = config.guildId || process.env.GUILD_ID || null;
    const writeGlobal = process.env.COMMAND_SCOPE === 'global';

    if (!writeGlobal) {
      if (!guildId) {
        throw new Error('GUILD_ID required unless COMMAND_SCOPE=global');
      }
      await rest.put(Routes.applicationGuildCommands(config.clientId, guildId), {
        body: commands,
      });
      console.log(`Wrote guild scope (${guildId}): ${commands.length}.`);
    } else {
      await rest.put(Routes.applicationCommands(config.clientId), { body: commands });
      console.log(`Wrote global scope: ${commands.length}.`);
      for (const id of guildIdsToClear(guildId)) {
        await rest.put(Routes.applicationGuildCommands(config.clientId, id), { body: [] });
        console.log(`Cleared guild scope (${id}): 0.`);
      }
    }
    process.exit(0);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
})();
