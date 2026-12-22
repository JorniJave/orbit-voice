const { wipeGuild } = require('../db');

async function handleGuildDelete(guild) {
  wipeGuild(guild.id);
  console.log(`Left guild: ${guild.id} — data wiped`);
}

module.exports = { handleGuildDelete };
