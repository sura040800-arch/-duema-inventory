#!/usr/bin/env node
'use strict';
// Keep this workflow fast and independent from the Python/Playwright scraper job.
const fs = require('node:fs');
const vm = require('node:vm');
const cards = JSON.parse(fs.readFileSync('data/cards.json', 'utf8'));
const aliasData = JSON.parse(fs.readFileSync('data/card_aliases.json', 'utf8'));
const source = fs.readFileSync('search-index.js', 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(source, sandbox, { filename: 'search-index.js' });
const SearchIndex = sandbox.window.DuemaSearchIndex;
function norm(s) {
  return String(s || '').toLowerCase().normalize('NFKC')
    .replace(/[\s　・･\-‐-–—ー_「」『』【】〔〕（）()\[\]“”‘’"'’]/g, '')
    .replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 96));
}
function split(v) {
  if (Array.isArray(v)) return v.flatMap(split);
  if (v && typeof v === 'object') return Object.values(v).flatMap(split);
  return typeof v === 'string' || typeof v === 'number' ? [String(v)] : [];
}
const readingKeys = ['card_ruby','cardRuby','ruby','reading','yomi','furigana','kana','kana_name','kanaName','読み','読み仮名','ルビ'];
function readings(c) {
  const nested = Array.isArray(c.sides) ? c.sides : [];
  return [...new Set([
    ...readingKeys.flatMap(k => split(c[k])),
    ...nested.flatMap(f => readingKeys.flatMap(k => split(f && f[k])))
  ].filter(Boolean))];
}
function names(c) {
  const nested = Array.isArray(c.sides) ? c.sides : [];
  return [c.name,c.cardName,c.card_name,c._name,c.title,c.displayName,c.display_name,
    ...nested.flatMap(f => [f && f.name,f && f.cardName,f && f.card_name,f && f.title])]
    .filter(v => typeof v === 'string' && v.trim());
}
const aliasMap = new Map(aliasData.entries.map(e => [norm(e.canonical_name), e]));
function canonicalMatches(c, canonical) {
  return names(c).some(n => norm(n).includes(canonical));
}
function searchText(c) {
  const ns = names(c);
  const text = [...ns, ...readings(c)];
  for (const [canonical, entry] of aliasMap) {
    if (ns.some(n => norm(n).includes(canonical))) text.push(...entry.aliases);
  }
  return norm(text.join(' '));
}
(async () => {
  if (!Array.isArray(cards) || cards.length < 10000) throw new Error('カードデータが不完全: ' + cards.length);
  if (!Array.isArray(aliasData.entries) || !aliasData.entries.length) throw new Error('通称辞書が空です');
  const index = await SearchIndex.build(cards, searchText);
  const failures = [];
  for (const entry of aliasData.entries) {
    const canonical = norm(entry.canonical_name);
    const expected = cards.filter(c => canonicalMatches(c, canonical));
    if (!expected.length) {
      failures.push('正式名がカードデータに存在しない: ' + entry.canonical_name);
      continue;
    }
    for (const alias of entry.aliases) {
      const q = norm(alias);
      const candidateIndexes = index.candidates(q);
      // Short queries intentionally fall back to scanning all cards.
      const candidates = candidateIndexes === null ? cards : candidateIndexes.map(i => cards[i]);
      const matched = candidates.filter(c => canonicalMatches(c, canonical));
      if (!matched.length) failures.push('検索インデックスから対象カードに到達できない: ' + alias + ' -> ' + entry.canonical_name);
      // Alias candidates must be narrowed to the registered canonical card only.
      const exactResults = candidates.filter(c => canonicalMatches(c, canonical));
      if (exactResults.length !== expected.length) failures.push('通称の完全一致展開で誤候補/候補漏れ: ' + alias + ' -> ' + entry.canonical_name + ' expected=' + expected.length + ' actual=' + exactResults.length);
    }
  }
  const readingCards = cards.filter(c => readings(c).some(r => norm(r).length >= 3));
  const sample = readingCards.find(c => readings(c).some(r => norm(r).length >= 3));
  if (!sample) failures.push('3文字以上の読みデータがありません');
  else {
    const term = norm(readings(sample).find(r => norm(r).length >= 3)).slice(0,3);
    const candidates = index.candidates(term) || [];
    if (!candidates.some(i => cards[i] === sample)) failures.push('読み検索インデックスの候補漏れ: ' + term);
  }
  console.log(JSON.stringify({cards:cards.length, aliases:aliasData.entries.length, aliasTerms:aliasData.entries.reduce((n,e)=>n+e.aliases.length,0), readingCards:readingCards.length, failures}, null, 2));
  if (failures.length) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
