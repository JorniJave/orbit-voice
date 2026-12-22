require('dotenv').config({ override: false });

const config = {
  token: process.env.DISCORD_TOKEN,
  clientId: process.env.CLIENT_ID,
  guildId: process.env.GUILD_ID || null,
  createCooldownMs: 1200,
  maxChannelNameLength: 100,
};

if (!config.token) {
  console.error('Missing DISCORD_TOKEN in .env');
  process.exit(1);
}

if (!config.clientId) {
  console.error('Missing CLIENT_ID in .env');
  process.exit(1);
}

for (const [k,v] of Object.entries(globalThis.botConfig?.timers || {})) {
  if (!Object.hasOwn(config,k) || typeof config[k] !== 'number' || !Number.isSafeInteger(v) || v<=0) throw Error(k);
  config[k]=v;
}
module.exports = config;
