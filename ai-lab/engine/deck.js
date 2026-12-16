'use strict';

/**
 * Small, dependency-free deck utilities for the AI Lab.
 * This is validation infrastructure, not a complete official deck-rule
 * implementation. Special card restrictions must be supplied as policy.
 */

function normalizeCardName(value) {
  return String(value || '').normalize('NFKC').replace(/[\s　]/g, '');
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

/**
 * Baseline validation for all three deck sections under rules 100.2–100.4.
 * Official restricted/banned lists and card-text exceptions must be injected
 * separately; this function does not claim full tournament legality.
 */
function validateDeckSections(sections, cardsById, policy = {}) {
  if (!sections || typeof sections !== 'object') {
    return { valid: false, errors: ['deck sections are required'], sections: {} };
  }
  const definitions = {
    mainDeck: { minCards: 40, maxCards: 40, maxCopies: 4 },
    superDimensional: { minCards: 0, maxCards: 8, maxCopies: 4 },
    superGR: { minCards: 0, maxCards: 12, maxCopies: 2 }
  };
  const results = {};
  const errors = [];
  for (const [section, base] of Object.entries(definitions)) {
    const list = sections[section] === undefined ? [] : sections[section];
    if (!Array.isArray(list)) {
      results[section] = { valid: false, errors: ['section must be an array'], count: 0 };
      errors.push(section + ': section must be an array');
      continue;
    }
    const sectionPolicy = {
      ...policy,
      minCards: base.minCards,
      maxCards: base.maxCards,
      maxCopies: base.maxCopies
    };
    if (section === 'superGR' && list.length !== 0) sectionPolicy.minCards = 12;
    results[section] = validateDeck(list, cardsById, sectionPolicy);
    if (!results[section].valid) {
      errors.push(...results[section].errors.map(error => section + ': ' + error));
    }
  }
  const unknownSections = Object.keys(sections).filter(key => !Object.hasOwn(definitions, key));
  if (unknownSections.length) errors.push('unknown deck sections: ' + unknownSections.join(', '));
  return { valid: errors.length === 0, errors, sections: results };
}

const api = { normalizeCardName, resolveDeckEntries, getDeckBuildingName, validateDeck, validateDeckSections, createCardIndex };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIDeck = api;
