'use strict';

/**
 * Lazy, read-only adapter for the existing official-card dataset.
 * Call this only after the user opens AI Lab; never from the collection app boot path.
 */

async function loadCardData(url = '../data/cards.json', fetchImpl = (typeof fetch === 'function' ? fetch : null)) {
  if (!fetchImpl) throw new Error('fetch is unavailable in this environment');
  const response = await fetchImpl(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error('カードデータを読み込めません: HTTP ' + response.status);
  const cards = await response.json();
  if (!Array.isArray(cards)) throw new Error('カードデータの形式が正しくありません');

  const byId = new Map();
  const byName = new Map();
  for (const card of cards) {
    if (!card || !card.id || !card.name) continue;
    byId.set(String(card.id), card);
    const key = String(card.name).normalize('NFKC').replace(/[\\s　]/g, '');
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(card);
  }
  return {
    count: byId.size,
    getById: id => byId.get(String(id)) || null,
    getByName: name => byName.get(String(name).normalize('NFKC').replace(/[\\s　]/g, '')) || [],
    search: query => {
      const q = String(query || '').normalize('NFKC').trim().toLowerCase();
      if (!q) return [];
      return cards.filter(card =>
        String(card.name || '').toLowerCase().includes(q) ||
        String(card.card_ruby || '').toLowerCase().includes(q) ||
        String(card.text || '').toLowerCase().includes(q)
      );
    }
  };
}

const api = { loadCardData };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAICardData = api;
