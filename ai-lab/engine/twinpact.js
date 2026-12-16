'use strict';

/**
 * Twinpact characteristic selection for Comprehensive Rules 810.1-810.5.
 *
 * A Twinpact is one physical card with two card sections. This helper never
 * treats the two sections as two physical cards. Callers must supply parsed,
 * verified section data; this module does not infer card text or legality.
 */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeSide(side, expectedId) {
  if (!side || typeof side !== 'object' ||
      typeof side.name !== 'string' || !side.name.trim() ||
      !Array.isArray(side.cardTypes) || side.cardTypes.length === 0 ||
      !side.cardTypes.every(type => typeof type === 'string' && type.trim())) {
    throw new TypeError('each Twinpact side requires a name and cardTypes');
  }
  if (side.id !== expectedId) throw new Error('Twinpact side id mismatch');
  return clone(side);
}

function normalizeTwinpact(card) {
  if (!card || typeof card.id !== 'string' || !card.id ||
      !card.twinpact || card.twinpact !== true) {
    throw new TypeError('a Twinpact card with a stable physical card id is required');
  }
  const creature = normalizeSide(card.sides && card.sides.creature, 'creature');
  const spell = normalizeSide(card.sides && card.sides.spell, 'spell');
  return {
    id: card.id,
    twinpact: true,
    sides: { creature, spell }
  };
}

function getDeckConstructionName(card) {
  const twin = normalizeTwinpact(card);
  return twin.sides.creature.name + ' / ' + twin.sides.spell.name;
}

function getEligibleSides(twin, requestedCardType) {
  const sides = [twin.sides.creature, twin.sides.spell];
  if (!requestedCardType) return sides;
  return sides.filter(side => side.cardTypes.includes(requestedCardType));
}

/**
 * context:
 * - deckbuilding: combined name only (810.5)
 * - game-name: choose one side name; creature in battle is forced to creature side (810.4)
 * - characteristic: choose one eligible section, optionally restricted by card type (810.3/810.3a)
 */
function resolveTwinpactReference(card, {
  context,
  requestedCardType = null,
  chosenSide = null,
  isInBattleZoneAsCreature = false
} = {}) {
  const twin = normalizeTwinpact(card);
  if (context === 'deckbuilding') {
    if (requestedCardType || chosenSide || isInBattleZoneAsCreature) {
      return { status: 'invalid', reason: 'deck construction name does not use game-side selection' };
    }
    return { status: 'resolved', physicalCardId: twin.id, name: getDeckConstructionName(card) };
  }

  if (!['game-name', 'characteristic'].includes(context)) {
    return { status: 'unsupported', reason: 'explicit Twinpact reference context is required' };
  }
  if (context === 'game-name' && requestedCardType) {
    return { status: 'invalid', reason: 'game-name reference and card-type characteristic selection are separate operations' };
  }

  const eligible = getEligibleSides(twin, requestedCardType);
  if (eligible.length === 0) {
    return { status: 'not-applicable', reason: 'neither Twinpact section has the requested card type' };
  }

  if (context === 'game-name' && isInBattleZoneAsCreature) {
    return {
      status: 'resolved',
      physicalCardId: twin.id,
      selectedSide: 'creature',
      name: twin.sides.creature.name
    };
  }

  if (chosenSide !== 'creature' && chosenSide !== 'spell') {
    if (eligible.length === 1) {
      const side = eligible[0];
      return {
        status: 'resolved',
        physicalCardId: twin.id,
        selectedSide: side.id,
        name: side.name,
        characteristics: context === 'characteristic' ? clone(side) : undefined
      };
    }
    return {
      status: 'choice-required',
      physicalCardId: twin.id,
      eligibleSides: eligible.map(side => side.id)
    };
  }

  const selected = twin.sides[chosenSide];
  if (!eligible.some(side => side.id === chosenSide)) {
    return { status: 'not-applicable', reason: 'selected side does not have the requested card type' };
  }
  return {
    status: 'resolved',
    physicalCardId: twin.id,
    selectedSide: chosenSide,
    name: selected.name,
    characteristics: context === 'characteristic' ? clone(selected) : undefined
  };
}

function getPhysicalCardIdentity(card) {
  const twin = normalizeTwinpact(card);
  return { physicalCardId: twin.id, isSinglePhysicalCard: true, sectionIds: ['creature', 'spell'] };
}

const api = {
  normalizeTwinpact,
  getDeckConstructionName,
  resolveTwinpactReference,
  getPhysicalCardIdentity
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAITwinpact = api;
