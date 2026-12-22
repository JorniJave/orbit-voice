'use strict';

const config = require('../config');
const { sanitizeName } = require('./templates');

const STYLE_PRESETS = [
  { value: 'faceit_1_15', label: 'Faceit · 1–1.5k', prefix: 'Faceit 1–1.5k' },
  { value: 'faceit_15_2', label: 'Faceit · 1.5–2k', prefix: 'Faceit 1.5–2k' },
  { value: 'faceit_2_25', label: 'Faceit · 2–2.5k', prefix: 'Faceit 2–2.5k' },
  { value: 'faceit_25_3', label: 'Faceit · 2.5–3k', prefix: 'Faceit 2.5–3k' },
  { value: 'faceit_3p', label: 'Faceit · 3k+', prefix: 'Faceit 3k+' },
  { value: 'faceit_l10', label: 'Faceit · Level 10', prefix: 'Faceit L10' },
  { value: 'prem_5_10', label: 'Premier · 5–10k', prefix: 'CS2 Premier 5–10k' },
  { value: 'prem_10_15', label: 'Premier · 10–15k', prefix: 'CS2 Premier 10–15k' },
  { value: 'prem_15_20', label: 'Premier · 15–20k', prefix: 'CS2 Premier 15–20k' },
  { value: 'prem_20_25', label: 'Premier · 20–25k', prefix: 'CS2 Premier 20–25k' },
  { value: 'prem_25_30', label: 'Premier · 25–30k', prefix: 'CS2 Premier 25–30k' },
  { value: 'prem_30p', label: 'Premier · 30k+', prefix: 'CS2 Premier 30k+' },
  { value: 'mm_only', label: 'MM · Only', prefix: 'MM Only' },
  { value: 'wingman', label: 'Wingman', prefix: 'Wingman' },
  { value: 'retake_dm', label: 'Retake / DM', prefix: 'Retake / DM' },
  { value: 'orbit_only', label: 'duel · Only', prefix: 'duel Only' },
  { value: 'arena_1v1', label: '1v1 Arena', prefix: '1v1 Arena' },
  { value: 'custom', label: 'Custom…', prefix: null },
];

const STATUS_PRESETS = [
  { label: 'Ищем +1', value: 'Ищем +1' },
  { label: 'Last slot', value: 'Last slot' },
  { label: 'Warmup', value: 'Warmup' },
  { label: 'Ranked', value: 'Ranked' },
  { label: 'Only serious', value: 'Only serious' },
  { label: 'Chill / music', value: 'Chill / music' },
  { label: 'Очистить статус', value: '__clear__' },
];

const BITRATE_PRESETS = [
  { label: '64 kbps', value: '64000' },
  { label: '96 kbps', value: '96000' },
  { label: '128 kbps', value: '128000' },
  { label: '256 kbps', value: '256000' },
];

function detectNameFamily(channelName) {
  const n = String(channelName || '').trim();
  if (/^faceit\b/i.test(n)) return 'faceit';
  if (/^(cs2\s+)?premier\b/i.test(n) || /^cs2 premier/i.test(n)) return 'premier';
  if (/^mm\b/i.test(n)) return 'mm';
  return null;
}

function extractStylePrefix(channelName) {
  const name = String(channelName || '').trim();
  if (!name) return null;

  if (name.includes('·')) {
    const left = name.split('·')[0].trim();
    return left || null;
  }
  if (name.includes('*')) {
    const left = name.split('*')[0].trim();
    return left || null;
  }

  const known = [...STYLE_PRESETS]
    .filter((p) => p.prefix)
    .sort((a, b) => b.prefix.length - a.prefix.length);
  for (const p of known) {
    if (name.toLowerCase().startsWith(p.prefix.toLowerCase())) return p.prefix;
  }
  if (detectNameFamily(name)) {
    // e.g. "Faceit * nick" already handled; bare "Faceit something"
    const m = name.match(/^(Faceit(?:\s+L?\d[\w.+–-]*)?|CS2\s+Premier(?:\s+[\w.+–-]*)?|Premier(?:\s+[\w.+–-]*)?|MM(?:\s+Only)?|Wingman|Retake\s*\/\s*DM|duel(?:\s+Only)?|1v1\s+Arena)/i);
    if (m) return m[1].trim();
  }
  return null;
}

function extractOwnerSuffix(channelName, room, guild) {
  const name = String(channelName || '').trim();
  if (!name) return ownerDisplayFromRoom(room, guild);

  const dot = name.split('·').map((s) => s.trim());
  if (dot.length >= 2 && dot[dot.length - 1]) {
    return dot[dot.length - 1].slice(0, 80);
  }

  const star = name.split('*').map((s) => s.trim());
  if (star.length >= 2 && star[star.length - 1]) {
    return star[star.length - 1].slice(0, 80);
  }

  const prefix = extractStylePrefix(name);
  if (prefix && name.length > prefix.length) {
    const rest = name.slice(prefix.length).replace(/^[\s·*\-–—]+/, '').trim();
    if (rest) return rest.slice(0, 80);
  }

  return ownerDisplayFromRoom(room, guild);
}

/** Keep Faceit/Premier/etc. tag when user edits only the nick/tail via «Название». */
function mergeRenameKeepingStyle(currentName, input) {
  const cleaned = String(input ?? '').trim();
  if (!cleaned) return null;

  // Full styled paste — keep as-is
  if (detectNameFamily(cleaned) || extractStylePrefix(cleaned)) {
    const looksLikeFull =
      cleaned.includes('·') ||
      cleaned.includes('*') ||
      STYLE_PRESETS.some(
        (p) => p.prefix && cleaned.toLowerCase().startsWith(p.prefix.toLowerCase())
      );
    if (looksLikeFull || detectNameFamily(cleaned)) {
      return sanitizeName(cleaned.slice(0, config.maxChannelNameLength));
    }
  }

  const prefix = extractStylePrefix(currentName);
  if (prefix) {
    // User typed only a new tail — preserve Elo/mode tag
    if (!detectNameFamily(cleaned) && !cleaned.toLowerCase().startsWith(prefix.toLowerCase())) {
      const joined = `${prefix} · ${cleaned}`;
      return sanitizeName(joined.slice(0, config.maxChannelNameLength));
    }
  }

  return sanitizeName(cleaned.slice(0, config.maxChannelNameLength));
}

function ownerDisplayFromRoom(room, guild) {
  const ownerId = room?.ownerIds?.[0];
  if (!ownerId || !guild) return null;
  const member = guild.members.cache.get(ownerId);
  return member?.displayName || member?.user?.username || null;
}

function buildStyledChannelName(presetValue, channelName, room, guild) {
  const preset = STYLE_PRESETS.find((p) => p.value === presetValue);
  if (!preset || preset.value === 'custom' || !preset.prefix) {
    return null;
  }
  const suffix = extractOwnerSuffix(channelName, room, guild);
  const joined = suffix ? `${preset.prefix} · ${suffix}` : preset.prefix;
  return sanitizeName(joined.slice(0, config.maxChannelNameLength));
}

function styleSelectOptions() {
  return STYLE_PRESETS.map((p) => ({
    label: p.label.slice(0, 100),
    value: p.value,
    description:
      p.value === 'custom'
        ? 'Своё название'
        : p.prefix
          ? p.prefix.slice(0, 100)
          : undefined,
  }));
}

module.exports = {
  STYLE_PRESETS,
  STATUS_PRESETS,
  BITRATE_PRESETS,
  detectNameFamily,
  extractStylePrefix,
  extractOwnerSuffix,
  mergeRenameKeepingStyle,
  buildStyledChannelName,
  styleSelectOptions,
};