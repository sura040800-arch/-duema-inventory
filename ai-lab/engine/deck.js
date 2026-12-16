'use strict';

/**
 * Small, dependency-free deck utilities for the AI Lab.
 * This is validation infrastructure, not a complete official deck-rule
 * implementation. Special card restrictions must be supplied as policy.
 */

function normalizeCardName(value) {
  return String(value || '').normalize('NFKC').replace(/[\\s　]/g, '');
}

function resolveDeckEntries(deck, cardsById) {
  if (!Array.isArray(deck)) throw new TypeError('deck must be an array');
  return deck.map((entry) => {
    const id = typeof entry === 'string' ? entry : entry && entry.id;
    if (!id || !cardsById.has(id)) {
      throw new Error('Unknown card id: ' + String(id || '(empty)'));
    }
    return cardsById.get(id);
  });
}

function getDeckBuildingName(card, policy = {}) {
  const rawName = typeof policy.deckBuildingNameForCard === 'function'
    ? policy.deckBuildingNameForCard(card)
    : card && card.name;
  return normalizeCardName(rawName);
}

function validateDeck(deck, cardsById, policy = {}) {
  const minCards = Number.isInteger(policy.minCards) ? policy.minCards : 40;
  const maxCards = Number.isInteger(policy.maxCards) ? policy.maxCards : 40;
  const maxCopies = Number.isInteger(policy.maxCopies) ? policy.maxCopies : 4;
  const errors = [];
  let resolved = [];

  try {
    resolved = resolveDeckEntries(deck, cardsById);
  } catch (error) {
    return { valid: false, errors: [error.message], count: Array.isArray(deck) ? deck.length : 0 };
  }

  if (resolved.length < minCards || resolved.length > maxCards) {
    errors.push('デッキ枚数は ' + minCards + '〜' + maxCards + ' 枚です（現在 ' + resolved.length + ' 枚）');
  }

  const counts = new Map();
  for (const card of resolved) {
    const key = getDeckBuildingName(card, policy);
    if (!key) {
      errors.push('カード名が取得できないカードがあります');
      continue;
    }
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  for (const [name, count] of counts) {
    const allowed = typeof policy.maxCopiesForName === 'function'
      ? policy.maxCopiesForName(name, count)
      : maxCopies;
    if (count > allowed) errors.push(name + ' は ' + allowed + ' 枚までです（現在 ' + count + ' 枚）');
  }

  if (typeof policy.extraValidation === 'function') {
    const extra = policy.extraValidation(resolved);
    if (Array.isArray(extra)) errors.push(...extra);
  }

  return {
    valid: errors.length === 0,
    errors,
    count: resolved.length,
    uniqueNames: counts.size,
    cards: resolved
  };
}

function createCardIndex(cards) {
  if (!Array.isArray(cards)) throw new TypeError('cards must be an array');
  const byId = new Map();
  for (const card of cards) {
    if (card && card.id) byId.set(String(card.id), card);
  }
  return byId;
}

const api = { normalizeCardName, resolveDeckEntries, getDeckBuildingName, validateDeck, createCardIndex };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIDeck = api;
