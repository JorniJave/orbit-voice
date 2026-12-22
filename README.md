# Orbit Voice · v2

[Русский](README.ru.md) · Node.js 22.14+ (22.x) · discord.js 14 · SQLite

Private voice rooms and team finder with owner controls, saved preferences, permissions, regions and cleanup.

## Install

1. Create a dedicated application in the [Discord Developer Portal](https://discord.com/developers/applications). Install with `bot` and `applications.commands`. Grant View Channels, Send Messages, Embed Links, Attach Files and Read Message History. See additional permissions below.
2. Run `npm ci` and `npm test`. Copy `config.example.json` to `config.json`. Set the application `clientId` and server `guildId` as quoted strings. Set `language` to `en` or `ru`, then customize `title` and `color`. Command names stay stable. Edit wording in [locales](locales).
3. Set `DISCORD_TOKEN` in host secrets or a local `.env` based on the example. Keep it out of Git. Run `npm run register`, then `npm start`. Registration replaces this application's commands on the selected server. Register again and restart after changing languages.
4. Run a single instance from the root, persist `data/` across deployments and allow writes to `.runtime/`. Install a font such as DejaVu Sans on Linux. Version 2 uses a different database schema. Back up v1 and start with a new config. Old records are not imported automatically.

## First run

Grant Manage Channels, Manage Roles, Connect and Move Members. Add Mute and Deafen Members for moderation. Run `/setup` for a new category and `/rooms presets` for ready-made generators, or configure existing voice channels in `generators`. Join and leave with a second account. Use `/roompanel` to restore controls.

For an open team set `mode: "template"` and `locked: false`. Templates support `hidden`, `bitrate`, `rtc_region`, `allowed_role_ids`, `text_in_voice`, `{username}` and `{seq}`. Generators are keyed by trigger channel ID. Back up live categories before resetting.

## Commands

`/roompanel` · `/rooms` · `/settings` · `/setup` · `/voice`

## config.json excerpt

Merge with the example and replace IDs. See [settings keys](settings.keys.json). Configured fields are reapplied on startup. Omit a field to manage it through Discord. Removing a list entry from config leaves the stored record intact. User-defined names retain their original language.

```json
{
  "settings": {
    "categoryId": "CATEGORY_ID",
    "logChannelId": "LOG_ID",
    "staffRoleIds": [
      "ROLE_ID"
    ]
  },
  "generators": [
    {
      "triggerChannelId": "VOICE_ID",
      "mode": "private",
      "targetCategoryId": "CATEGORY_ID",
      "template": {
        "name_pattern": "◇ {username}",
        "user_limit": 5,
        "locked": true,
        "owner_panel": true,
        "one_per_user": true,
        "send_panel_in_channel": true,
        "delete_when_empty": true
      }
    }
  ]
}
```

Tests use isolated databases and simulated Discord interactions. Verify permissions and commands on a test guild before production.
