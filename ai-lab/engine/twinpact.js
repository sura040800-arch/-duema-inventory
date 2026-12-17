'use strict';

/**
 * Twinpact characteristic selection for Comprehensive Rules 810.1-810.5.
 * A Twinpact is one physical card with two card sections. The section IDs
 * are data-driven (not assumed to be creature/spell); parsed card data must
 * provide the official top-to-bottom order and each section's card types.
 */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

const OFFICIAL_TYPE_MAP = [
  ["クリーチャー", "creature"],
  ["呪文", "spell"],
  ["タマシード", "tamaseed"],
  ["フィールド", "field"],
  ["クロスギア", "crossgear"],
  ["城", "castle"],
  ["オーラ", "aura"],
  ["鼓動", "pulse"]
];

function fromOfficialCardRecord(card) {
  if (!card || card.twinpact !== true || !Array.isArray(card.sides) || card.sides.length !== 2) {
    return { status: 'unsupported', reason: 'official record does not contain exactly two verified Twinpact sides' };
  }
  const sides = [];
  for (let index = 0; index < card.sides.length; index += 1) {
    const source = card.sides[index];
    if (!source || typeof source.name !== 'string' || !source.name.trim() ||
        typeof source.type !== 'string' || !source.type.trim()) {
      return { status: 'unsupported', reason: 'official Twinpact side is missing its name or card type', sideIndex: index };
    }
    const cardTypes = OFFICIAL_TYPE_MAP
      .filter(([label]) => source.type.includes(label))
      .map(([, key]) => key);
    if (cardTypes.length === 0) {
      return { status: 'unsupported', reason: 'unmapped official card type: ' + source.type, sideIndex: index };
    }
    sides.push({
      ...clone(source),
      id: String(card.id) + ':side:' + index,
      name: source.name,
      cardTypes
    });
  }
  try {
    return { status: 'resolved', card: normalizeTwinpact({ id: String(card.id), twinpact: true, sides }) };
  } catch (error) {
    return { status: 'unsupported', reason: error.message };
  }
}

function normalizeTwinpact(card) {
  if (!card || typeof card.id !== 'string' || !card.id || card.twinpact !== true ||
      !Array.isArray(card.sides) || card.sides.length !== 2) {
    throw new TypeError('a Twinpact must have one physical id and exactly two ordered sides');
  }
  const seen = new Set();
  const sides = card.sides.map(side => {
    if (!side || typeof side.id !== 'string' || !side.id ||
        seen.has(side.id) || typeof side.name !== 'string' || !side.name.trim() ||
        !Array.isArray(side.cardTypes) || side.cardTypes.length === 0 ||
        !side.cardTypes.every(type => typeof type === 'string' && type.trim())) {
      throw new TypeError('each Twinpact side needs a unique id, name, and cardTypes');
    }
    seen.add(side.id);
    return clone(side);
  });
  return { id: card.id, twinpact: true, sides };
}

function getDeckConstructionName(card) {
  const twin = normalizeTwinpact(card);
  return twin.sides.map(side => side.name).join(' / ');
}

function resolveTwinpactReference(card, {
  context,
  requestedCardType = null,
  chosenSide = null,
  chooserRole = null,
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

  if (context === 'game-name' && isInBattleZoneAsCreature) {
    const creatureSides = twin.sides.filter(side => side.cardTypes.includes('creature'));
    if (creatureSides.length !== 1) {
      return { status: 'unsupported', reason: 'battle-zone creature name needs exactly one creature section' };
    }
    const side = creatureSides[0];
    return { status: 'resolved', physicalCardId: twin.id, selectedSide: side.id, name: side.name };
  }

  const eligible = requestedCardType
    ? twin.sides.filter(side => side.cardTypes.includes(requestedCardType))
    : twin.sides;
  if (eligible.length === 0) {
    return { status: 'not-applicable', reason: 'neither Twinpact section has the requested card type' };
  }
  if (chosenSide !== null) {
    const requiredChooserRole = context === 'game-name' ? 'effect-user' : 'owner';
    if (eligible.length > 1 && chooserRole !== requiredChooserRole) {
      return { status: 'unsupported', reason: 'Twinpact side selection requires the rule-defined chooser: ' + requiredChooserRole, requiredChooserRole };
    }
    const selected = eligible.find(side => side.id === chosenSide);
    if (!selected) {
      return { status: 'not-applicable', reason: 'selected side is not eligible for this reference' };
    }
    return {
      status: 'resolved',
      physicalCardId: twin.id,
      selectedSide: selected.id,
      name: selected.name,
      characteristics: context === 'characteristic' ? clone(selected) : undefined
    };
  }
  if (eligible.length > 1) {
    return {
      status: 'choice-required', physicalCardId: twin.id,
      eligibleSides: eligible.map(side => side.id),
      requiredChooserRole: context === 'game-name' ? 'effect-user' : 'owner'
    };
  }
  const selected = eligible[0];
  return {
    status: 'resolved',
    physicalCardId: twin.id,
    selectedSide: selected.id,
    name: selected.name,
    characteristics: context === 'characteristic' ? clone(selected) : undefined
  };
}

function getPhysicalCardIdentity(card) {
  const twin = normalizeTwinpact(card);
  return {
    physicalCardId: twin.id,
    isSinglePhysicalCard: true,
    sectionIds: twin.sides.map(side => side.id)
  };
}

const api = { fromOfficialCardRecord, normalizeTwinpact, getDeckConstructionName, resolveTwinpactReference, getPhysicalCardIdentity };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAITwinpact = api;
