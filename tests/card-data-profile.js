#!/usr/bin/env node
'use strict';
// Read-only profile of the published card payload. This does not rewrite card data.
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.cwd(), 'data', 'cards.json');
const raw = fs.readFileSync(file, 'utf8');
const cards = JSON.parse(raw);
const list = Array.isArray(cards) ? cards : (cards.cards || cards.data || []);
if (!Array.isArray(list) || list.length < 10000) {
  throw new Error('Unexpected card payload shape/count: ' + list.length);
}
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const totals = new Map();
const presence = new Map();
const samples = new Map();
function add(key, value) {
  if (value == null || value === '') return;
  totals.set(key, (totals.get(key) || 0) + bytes(value));
  presence.set(key, (presence.get(key) || 0) + 1);
  if (!samples.has(key)) samples.set(key, value);
}
for (const card of list) {
  if (!card || typeof card !== 'object') continue;
  for (const [key, value] of Object.entries(card)) {
    add(key, value);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [childKey, childValue] of Object.entries(value)) add(key + '.' + childKey, childValue);
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        for (const [childKey, childValue] of Object.entries(item)) add(key + '[].' + childKey, childValue);
      }
    }
  }
}
const ranked = [...totals].sort((a,b) => b[1]-a[1]);
const totalBytes = Buffer.byteLength(raw, 'utf8');
const groups = {
  identity: ['id','number','name','_name','cardName','card_name','title'],
  image: ['image','imageUrl','image_url','cardImage','card_image','img','thumbnail','thumbnailUrl','thumbnail_url','data-src','data-original','data-lazy-src','src','url'],
  reading: ['card_ruby','cardRuby','ruby','reading','yomi','furigana','kana','kana_name','kanaName','読み','読み仮名','ルビ'],
  rulesText: ['specialAbility','special_ability','specialAbilities','abilities','ability','card_text','text','effect','effects'],
  printMetadata: ['releaseDate','release_date','発売日','date','publishedAt','published_at','release_order','set','setName','収録弾','rarity','rare','レアリティ']
};
const groupStats = {};
for (const [group, keys] of Object.entries(groups)) {
  let sum = 0, count = 0;
  for (const [key, amount] of totals) {
    const leaf = key.split('.').pop().replace(/\[\]/g, '');
    if (keys.includes(leaf)) { sum += amount; count += presence.get(key) || 0; }
  }
  groupStats[group] = {estimatedBytes: sum, fieldOccurrences: count};
}
console.log(JSON.stringify({
  cards: list.length,
  rawBytes: totalBytes,
  rawMiB: +(totalBytes / 1048576).toFixed(2),
  averageBytesPerCard: Math.round(totalBytes / list.length),
  topFields: ranked.slice(0, 30).map(([field, size]) => ({
    field, estimatedMiB: +(size / 1048576).toFixed(2),
    occurrences: presence.get(field) || 0,
    sample: String(JSON.stringify(samples.get(field)) || '').slice(0, 180)
  })),
  groupStats
}, null, 2));
