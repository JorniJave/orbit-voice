const {
  Client,
  GatewayIntentBits,
  Partials,
  Collection,
} = require('discord.js');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { assertSingleInstance } = require('./util/singleInstance');
assertSingleInstance(config.token, 'Orbit Voice');
require('./db');

const { handleReady } = require('./events/ready');
const { handleVoiceStateUpdate } = require('./events/voiceStateUpdate');
const { handleInteractionCreate } = require('./events/interactionCreate');
const { handleGuildCreate } = require('./events/guildCreate');
const { handleGuildDelete } = require('./events/guildDelete');

const privileged = process.env.PRIVILEGED_INTENTS === '1';
const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates];
if (privileged) intents.push(GatewayIntentBits.GuildMembers);

const client = new Client({
  intents,
  partials: [Partials.Channel],
});

client.commands = new Collection();

const commandsPath = path.join(__dirname, 'commands');
for (const file of fs.readdirSync(commandsPath).filter((f) => f.endsWith('.js'))) {
  const command = require(path.join(commandsPath, file));
  client.commands.set(command.data.name, command);
}

client.once('clientReady', () => handleReady(client));
client.on('guildCreate', (guild) =>
  handleGuildCreate(guild).catch((err) => console.error('guildCreate error:', err))
);
client.on('guildDelete', (guild) =>
  handleGuildDelete(guild).catch((err) => console.error('guildDelete error:', err))
);
client.on('voiceStateUpdate', (oldState, newState) =>
  handleVoiceStateUpdate(oldState, newState).catch((err) =>
    console.error('voiceStateUpdate error:', err)
  )
);
client.on('interactionCreate', (interaction) =>
  handleInteractionCreate(interaction, client.commands).catch((err) =>
    console.error('interactionCreate error:', err)
  )
);

client.login(config.token);

process.on('unhandledRejection', (err) => {
  console.error('unhandledRejection:', err);
});
