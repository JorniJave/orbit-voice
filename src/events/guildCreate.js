async function handleGuildCreate(guild) {
  console.log(`Joined guild: ${guild.name} (${guild.id}) — run /rooms setup`);
}

module.exports = { handleGuildCreate };
