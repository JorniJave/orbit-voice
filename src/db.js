const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dataDir = process.env.BOT_DATA || path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new Database(path.join(dataDir, 'bot.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function ensureColumn(table, column, defSql) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${defSql}`);
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS guild_settings (
    guild_id TEXT PRIMARY KEY,
    category_id TEXT,
    log_channel_id TEXT,
    panel_channel_id TEXT,
    panel_message_id TEXT,
    private_role_ids TEXT NOT NULL DEFAULT '[]',
    manager_role_ids TEXT NOT NULL DEFAULT '[]',
    manager_user_ids TEXT NOT NULL DEFAULT '[]',
    create_cooldown_ms INTEGER NOT NULL DEFAULT 5000,
    staff_role_ids TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS generators (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    trigger_channel_id TEXT NOT NULL UNIQUE,
    mode TEXT NOT NULL CHECK(mode IN ('private', 'template')),
    target_category_id TEXT,
    template_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    next_seq INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS active_rooms (
    channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    generator_id INTEGER,
    type TEXT NOT NULL,
    owner_ids TEXT NOT NULL,
    locked INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    panel_message_id TEXT
  );

  CREATE TABLE IF NOT EXISTS user_room_prefs (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    name TEXT,
    user_limit INTEGER NOT NULL DEFAULT 0,
    locked INTEGER NOT NULL DEFAULT 1,
    hidden INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE INDEX IF NOT EXISTS idx_generators_guild ON generators(guild_id);
  CREATE INDEX IF NOT EXISTS idx_rooms_guild ON active_rooms(guild_id);
`);

ensureColumn('guild_settings', 'manager_role_ids', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('guild_settings', 'manager_user_ids', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('guild_settings', 'staff_role_ids', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('guild_settings', 'unverified_role_id', 'TEXT');
ensureColumn('generators', 'next_seq', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('active_rooms', 'panel_message_id', 'TEXT');
ensureColumn('user_room_prefs', 'rtc_region', 'TEXT');
ensureColumn('user_room_prefs', 'name_style', 'TEXT');

function parseJson(value, fallback) {
  try {
    const parsed = JSON.parse(value || '');
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function parseJsonArray(value) {
  const parsed = parseJson(value, []);
  return Array.isArray(parsed) ? parsed : [];
}

const DEFAULT_TEMPLATE = {
  name_pattern: '{user}',
  user_limit: 0,
  bitrate: null,
  rtc_region: null,
  video_quality_mode: null,
  nsfw: false,
  locked: false,
  hidden: false,
  owner_panel: false,
  send_panel_in_channel: false,
  text_in_voice: true,
  permission_preset: null,
  allowed_role_ids: [],
  one_per_user: false,
  delete_when_empty: true,
};

function normalizeTemplate(raw = {}, mode = 'template') {
  const base =
    mode === 'private'
      ? {
          ...DEFAULT_TEMPLATE,
          name_pattern: 'Комната {user}',
          locked: true,
          owner_panel: true,
          one_per_user: true,
          text_in_voice: true,
        }
      : { ...DEFAULT_TEMPLATE };

  const t = { ...base, ...(raw || {}) };
  t.user_limit = Math.max(0, Math.min(99, Number(t.user_limit) || 0));
  t.locked = Boolean(t.locked);
  t.hidden = Boolean(t.hidden);
  t.owner_panel = Boolean(t.owner_panel);
  t.send_panel_in_channel = Boolean(t.send_panel_in_channel);
  t.text_in_voice = t.text_in_voice !== false;
  t.one_per_user = Boolean(t.one_per_user);
  t.delete_when_empty = t.delete_when_empty !== false;
  t.nsfw = Boolean(t.nsfw);
  t.allowed_role_ids = Array.isArray(t.allowed_role_ids) ? t.allowed_role_ids : [];
  t.name_pattern = String(t.name_pattern || '{user}').slice(0, 100);
  if (t.bitrate != null) {
    const br = Number(t.bitrate);
    t.bitrate = Number.isFinite(br) ? br : null;
  }
  if (t.rtc_region === '' || t.rtc_region === 'auto') {
    t.rtc_region = null;
  } else if (t.rtc_region != null) {
    t.rtc_region = String(t.rtc_region).slice(0, 32);
  }
  if (t.video_quality_mode != null) {
    const vq = Number(t.video_quality_mode);
    t.video_quality_mode = vq === 1 || vq === 2 ? vq : null;
  }
  return t;
}

const stmts = {
  getSettings: db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?'),
  upsertSettings: db.prepare(`
    INSERT INTO guild_settings (
      guild_id, category_id, log_channel_id, panel_channel_id, panel_message_id,
      private_role_ids, manager_role_ids, manager_user_ids, create_cooldown_ms,
      staff_role_ids, unverified_role_id
    ) VALUES (
      @guild_id, @category_id, @log_channel_id, @panel_channel_id, @panel_message_id,
      @private_role_ids, @manager_role_ids, @manager_user_ids, @create_cooldown_ms,
      @staff_role_ids, @unverified_role_id
    )
    ON CONFLICT(guild_id) DO UPDATE SET
      category_id = @category_id,
      log_channel_id = @log_channel_id,
      panel_channel_id = @panel_channel_id,
      panel_message_id = @panel_message_id,
      private_role_ids = @private_role_ids,
      manager_role_ids = @manager_role_ids,
      manager_user_ids = @manager_user_ids,
      create_cooldown_ms = @create_cooldown_ms,
      staff_role_ids = @staff_role_ids,
      unverified_role_id = @unverified_role_id
  `),
  insertGenerator: db.prepare(`
    INSERT INTO generators (
      guild_id, trigger_channel_id, mode, target_category_id, template_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `),
  getGeneratorByTrigger: db.prepare(
    'SELECT * FROM generators WHERE trigger_channel_id = ?'
  ),
  getGeneratorById: db.prepare('SELECT * FROM generators WHERE id = ?'),
  getGeneratorsByGuild: db.prepare('SELECT * FROM generators WHERE guild_id = ? ORDER BY id'),
  updateGenerator: db.prepare(`
    UPDATE generators
    SET mode = ?, target_category_id = ?, template_json = ?, trigger_channel_id = ?
    WHERE id = ?
  `),
  deleteGenerator: db.prepare('DELETE FROM generators WHERE id = ? AND guild_id = ?'),
  insertRoom: db.prepare(`
    INSERT INTO active_rooms (
      channel_id, guild_id, generator_id, type, owner_ids, locked, hidden, created_at,
      panel_message_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  setRoomPanelMessage: db.prepare(
    'UPDATE active_rooms SET panel_message_id = ? WHERE channel_id = ?'
  ),
  selectGeneratorSeq: db.prepare('SELECT next_seq FROM generators WHERE id = ?'),
  bumpGeneratorSeq: db.prepare('UPDATE generators SET next_seq = ? WHERE id = ?'),
  getRoom: db.prepare('SELECT * FROM active_rooms WHERE channel_id = ?'),
  getRoomsByGuild: db.prepare('SELECT * FROM active_rooms WHERE guild_id = ?'),
  updateRoomOwners: db.prepare('UPDATE active_rooms SET owner_ids = ? WHERE channel_id = ?'),
  updateRoomFlags: db.prepare(
    'UPDATE active_rooms SET locked = ?, hidden = ? WHERE channel_id = ?'
  ),
  deleteRoom: db.prepare('DELETE FROM active_rooms WHERE channel_id = ?'),
  getUserPrefs: db.prepare(
    'SELECT * FROM user_room_prefs WHERE guild_id = ? AND user_id = ?'
  ),
  upsertUserPrefs: db.prepare(`
    INSERT INTO user_room_prefs (
      guild_id, user_id, name, user_limit, locked, hidden, rtc_region, name_style, updated_at
    ) VALUES (
      @guild_id, @user_id, @name, @user_limit, @locked, @hidden, @rtc_region, @name_style, @updated_at
    )
    ON CONFLICT(guild_id, user_id) DO UPDATE SET
      name = @name,
      user_limit = @user_limit,
      locked = @locked,
      hidden = @hidden,
      rtc_region = @rtc_region,
      name_style = @name_style,
      updated_at = @updated_at
  `),
  deleteGuildSettings: db.prepare('DELETE FROM guild_settings WHERE guild_id = ?'),
  deleteGuildGenerators: db.prepare('DELETE FROM generators WHERE guild_id = ?'),
  deleteGuildRooms: db.prepare('DELETE FROM active_rooms WHERE guild_id = ?'),
  deleteGuildPrefs: db.prepare('DELETE FROM user_room_prefs WHERE guild_id = ?'),
};

function getSettings(guildId) {
  const row = stmts.getSettings.get(guildId);
  if (!row) return null;
  return {
    guildId: row.guild_id,
    categoryId: row.category_id,
    logChannelId: row.log_channel_id,
    panelChannelId: row.panel_channel_id,
    panelMessageId: row.panel_message_id,
    privateRoleIds: parseJsonArray(row.private_role_ids),
    managerRoleIds: parseJsonArray(row.manager_role_ids),
    managerUserIds: parseJsonArray(row.manager_user_ids),
    unverifiedRoleId: row.unverified_role_id,
    staffRoleIds: parseJsonArray(row.staff_role_ids),
    createCooldownMs: Number(row.create_cooldown_ms) || 5000,
  };
}

function saveSettings(guildId, patch) {
  const current = getSettings(guildId) || {
    categoryId: null,
    logChannelId: null,
    panelChannelId: null,
    panelMessageId: null,
    privateRoleIds: [],
    managerRoleIds: [],
    managerUserIds: [],
    staffRoleIds: [],
    createCooldownMs: 5000,
  };

  stmts.upsertSettings.run({
    guild_id: guildId,
    category_id: patch.categoryId !== undefined ? patch.categoryId : current.categoryId,
    log_channel_id: patch.logChannelId !== undefined ? patch.logChannelId : current.logChannelId,
    panel_channel_id:
      patch.panelChannelId !== undefined ? patch.panelChannelId : current.panelChannelId,
    panel_message_id:
      patch.panelMessageId !== undefined ? patch.panelMessageId : current.panelMessageId,
    private_role_ids: JSON.stringify(
      patch.privateRoleIds !== undefined ? patch.privateRoleIds : current.privateRoleIds
    ),
    manager_role_ids: JSON.stringify(
      patch.managerRoleIds !== undefined ? patch.managerRoleIds : current.managerRoleIds
    ),
    manager_user_ids: JSON.stringify(
      patch.managerUserIds !== undefined ? patch.managerUserIds : current.managerUserIds
    ),
    unverified_role_id: patch.unverifiedRoleId !== undefined ? patch.unverifiedRoleId : current.unverifiedRoleId || null,
    staff_role_ids: JSON.stringify(
      patch.staffRoleIds !== undefined ? patch.staffRoleIds : current.staffRoleIds || []
    ),
    create_cooldown_ms:
      patch.createCooldownMs !== undefined ? patch.createCooldownMs : current.createCooldownMs,
  });

  return getSettings(guildId);
}

function setManagers(guildId, { managerRoleIds, managerUserIds } = {}) {
  const patch = {};
  if (managerRoleIds !== undefined) patch.managerRoleIds = managerRoleIds;
  if (managerUserIds !== undefined) patch.managerUserIds = managerUserIds;
  return saveSettings(guildId, patch);
}

function parseGenerator(row) {
  if (!row) return null;
  const mode = row.mode === 'private' ? 'private' : 'template';
  return {
    id: row.id,
    guildId: row.guild_id,
    triggerChannelId: row.trigger_channel_id,
    mode,
    targetCategoryId: row.target_category_id,
    template: normalizeTemplate(parseJson(row.template_json, {}), mode),
    createdAt: row.created_at,
  };
}

function addGenerator({ guildId, triggerChannelId, mode, targetCategoryId, template }) {
  const normalizedMode = mode === 'private' ? 'private' : 'template';
  const info = stmts.insertGenerator.run(
    guildId,
    triggerChannelId,
    normalizedMode,
    targetCategoryId || null,
    JSON.stringify(normalizeTemplate(template, normalizedMode)),
    Date.now()
  );
  return getGeneratorById(info.lastInsertRowid);
}

function getGeneratorByTrigger(channelId) {
  return parseGenerator(stmts.getGeneratorByTrigger.get(channelId));
}

function getGeneratorById(id) {
  return parseGenerator(stmts.getGeneratorById.get(id));
}

function getGeneratorsByGuild(guildId) {
  return stmts.getGeneratorsByGuild.all(guildId).map(parseGenerator);
}

function updateGenerator(id, patch) {
  const current = getGeneratorById(id);
  if (!current) return null;
  const mode = patch.mode !== undefined ? patch.mode : current.mode;
  const normalizedMode = mode === 'private' ? 'private' : 'template';
  let template;
  if (patch.replaceTemplate) {
    template = normalizeTemplate(patch.template || {}, normalizedMode);
  } else if (patch.template !== undefined) {
    template = normalizeTemplate({ ...current.template, ...patch.template }, normalizedMode);
  } else {
    template = normalizeTemplate(current.template, normalizedMode);
  }

  stmts.updateGenerator.run(
    normalizedMode,
    patch.targetCategoryId !== undefined ? patch.targetCategoryId : current.targetCategoryId,
    JSON.stringify(template),
    patch.triggerChannelId !== undefined ? patch.triggerChannelId : current.triggerChannelId,
    id
  );
  return getGeneratorById(id);
}

function removeGenerator(id, guildId) {
  return stmts.deleteGenerator.run(id, guildId);
}

function parseRoom(row) {
  if (!row) return null;
  return {
    channelId: row.channel_id,
    guildId: row.guild_id,
    generatorId: row.generator_id,
    type: row.type,
    ownerIds: parseJsonArray(row.owner_ids),
    locked: Boolean(row.locked),
    hidden: Boolean(row.hidden),
    createdAt: row.created_at,
    panelMessageId: row.panel_message_id || null,
  };
}

function insertRoom(room) {
  stmts.insertRoom.run(
    room.channelId,
    room.guildId,
    room.generatorId || null,
    room.type,
    JSON.stringify(room.ownerIds),
    room.locked ? 1 : 0,
    room.hidden ? 1 : 0,
    room.createdAt || Date.now(),
    room.panelMessageId || null
  );
  return getRoom(room.channelId);
}

function getRoom(channelId) {
  return parseRoom(stmts.getRoom.get(channelId));
}

function getRoomsByGuild(guildId) {
  return stmts.getRoomsByGuild.all(guildId).map(parseRoom);
}

function findOwnedPrivateRoom(guildId, ownerId) {
  return (
    getRoomsByGuild(guildId).find(
      (r) => r.type === 'private' && r.ownerIds.includes(ownerId)
    ) || null
  );
}

function findOwnedPanelRoom(guildId, ownerId) {
  return getRoomsByGuild(guildId).find((r) => r.ownerIds.includes(ownerId)) || null;
}

function updateRoomOwners(channelId, ownerIds) {
  stmts.updateRoomOwners.run(JSON.stringify(ownerIds), channelId);
}

function updateRoomFlags(channelId, locked, hidden) {
  stmts.updateRoomFlags.run(locked ? 1 : 0, hidden ? 1 : 0, channelId);
}

function deleteRoomRecord(channelId) {
  stmts.deleteRoom.run(channelId);
}

function normalizePrefRtcRegion(value) {
  if (value === '' || value === 'auto' || value == null) return null;
  return String(value).slice(0, 32);
}

function normalizePrefNameStyle(value) {
  if (value == null || value === '') return null;
  return String(value).slice(0, 64);
}

function getUserRoomPrefs(guildId, userId) {
  const row = stmts.getUserPrefs.get(guildId, userId);
  if (!row) {
    return {
      guildId,
      userId,
      name: null,
      userLimit: 0,
      locked: true,
      hidden: false,
      rtcRegion: null,
      nameStyle: null,
    };
  }
  return {
    guildId: row.guild_id,
    userId: row.user_id,
    name: row.name || null,
    userLimit: Number(row.user_limit) || 0,
    locked: Boolean(row.locked),
    hidden: Boolean(row.hidden),
    rtcRegion: normalizePrefRtcRegion(row.rtc_region),
    nameStyle: normalizePrefNameStyle(row.name_style),
  };
}

function saveUserRoomPrefs(guildId, userId, patch = {}) {
  const current = getUserRoomPrefs(guildId, userId);
  const rtcRegion =
    patch.rtcRegion !== undefined
      ? normalizePrefRtcRegion(patch.rtcRegion)
      : current.rtcRegion;
  const nameStyle =
    patch.nameStyle !== undefined
      ? normalizePrefNameStyle(patch.nameStyle)
      : current.nameStyle;
  stmts.upsertUserPrefs.run({
    guild_id: guildId,
    user_id: userId,
    name: patch.name !== undefined ? patch.name : current.name,
    user_limit: patch.userLimit !== undefined ? patch.userLimit : current.userLimit,
    locked: (patch.locked !== undefined ? patch.locked : current.locked) ? 1 : 0,
    hidden: (patch.hidden !== undefined ? patch.hidden : current.hidden) ? 1 : 0,
    rtc_region: rtcRegion,
    name_style: nameStyle,
    updated_at: Date.now(),
  });
  return getUserRoomPrefs(guildId, userId);
}

const takeGeneratorSeqTx = db.transaction((generatorId) => {
  const row = stmts.selectGeneratorSeq.get(generatorId);
  const current =
    row && row.next_seq != null && Number.isFinite(Number(row.next_seq))
      ? Number(row.next_seq)
      : 1;
  stmts.bumpGeneratorSeq.run(current + 1, generatorId);
  return current;
});

function takeGeneratorSeq(generatorId) {
  return takeGeneratorSeqTx(generatorId);
}

function setRoomPanelMessage(channelId, messageId) {
  stmts.setRoomPanelMessage.run(messageId || null, channelId);
}

function wipeGuild(guildId) {
  const tx = db.transaction(() => {
    stmts.deleteGuildRooms.run(guildId);
    stmts.deleteGuildGenerators.run(guildId);
    stmts.deleteGuildPrefs.run(guildId);
    stmts.deleteGuildSettings.run(guildId);
  });
  tx();
}

module.exports = {
  db,
  DEFAULT_TEMPLATE,
  normalizeTemplate,
  getSettings,
  saveSettings,
  setManagers,
  addGenerator,
  getGeneratorByTrigger,
  getGeneratorById,
  getGeneratorsByGuild,
  updateGenerator,
  removeGenerator,
  insertRoom,
  getRoom,
  getRoomsByGuild,
  findOwnedPrivateRoom,
  findOwnedPanelRoom,
  updateRoomOwners,
  updateRoomFlags,
  deleteRoomRecord,
  getUserRoomPrefs,
  saveUserRoomPrefs,
  takeGeneratorSeq,
  setRoomPanelMessage,
  wipeGuild,
};
