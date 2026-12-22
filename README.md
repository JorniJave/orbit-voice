# Orbit Voice

[Русский](README.ru.md) · Node.js 22.14+ · Discord.js 14 · SQLite

Temporary Discord voice rooms with private and team generators, owner controls and automatic cleanup.

## Start a dedicated bot

1. Create a bot in the [Discord Developer Portal](https://discord.com/developers/applications). Install it on one server with `bot` and `applications.commands`. Grant View Channels, Send Messages and Embed Links plus the permissions below. Startup replaces this application's slash commands on that server.
2. Run `npm ci`. Copy `config.example.json` to `config.json`. Enable Developer Mode in Discord and copy IDs as quoted strings. Set `guildId`, `language` (`en` or `ru`), `title` and hex `color`. Command names stay in English.
3. Set DISCORD_TOKEN in your hosting secrets or copy `.env.example` to `.env` and fill it locally. Keep both local files out of Git.

## Orbit Voice

Create two voice channels and one category. Set `generatorId` for locked rooms, `teamId` for open groups and `categoryId` for the resulting rooms. Choose `prefix`, `teamPrefix` and `limit` (1–99 seats). Grant Manage Channels, Manage Roles, Connect and Move Members across both generators and the destination.

Join either generator. The bot moves you into a new room. While inside, use `/lock`, `/unlock`, `/invite`, `/limit`, `/rename` or `/transfer` to another occupant. Locking blocks new connections except explicit invites and administrators. Empty managed rooms are removed, including on restart. Transfer before leaving an occupied room.

## Hosting and testing

Run `npm test` offline after installation, then `npm start` from the project root. Tests use mock Discord events and in-memory SQLite. Verify permissions on a test server first. Run one instance, persist and back up `data/`, and restart after config changes. Edit the paired English and Russian strings in `app.js` to change the wording.
