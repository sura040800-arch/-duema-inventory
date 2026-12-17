'use strict';

const assert = require('node:assert/strict');
const {
  fromOfficialCardRecord, getDeckConstructionName, resolveTwinpactReference, getPhysicalCardIdentity
} = require('../engine/twinpact.js');

const card = {
  id: 'physical-twinpact-001',
  twinpact: true,
  sides: [
    { id: 'top', name: 'Example Dragon', cardTypes: ['creature'], cost: 7, civilization: ['fire'], power: 7000, rulesText: 'Creature-side text' },
    { id: 'bottom', name: 'Example Flame', cardTypes: ['spell'], cost: 3, civilization: ['fire'], rulesText: 'Spell-side text' }
  ]
};

assert.equal(getDeckConstructionName(card), 'Example Dragon / Example Flame');
assert.deepEqual(getPhysicalCardIdentity(card), {
  physicalCardId: 'physical-twinpact-001', isSinglePhysicalCard: true,
  sectionIds: ['top', 'bottom']
});
assert.equal(resolveTwinpactReference(card, { context: 'game-name' }).status, 'choice-required');
assert.equal(resolveTwinpactReference(card, {
  context: 'game-name', isInBattleZoneAsCreature: true
}).name, 'Example Dragon');

const spellOnly = resolveTwinpactReference(card, { context: 'characteristic', requestedCardType: 'spell' });
assert.equal(spellOnly.status, 'resolved');
assert.equal(spellOnly.selectedSide, 'bottom');
assert.equal(spellOnly.characteristics.cost, 3);
assert.equal('power' in spellOnly.characteristics, false);

const creatureOnly = resolveTwinpactReference(card, { context: 'characteristic', requestedCardType: 'creature' });
assert.equal(creatureOnly.characteristics.cost, 7);
assert.equal(creatureOnly.characteristics.power, 7000);

assert.equal(resolveTwinpactReference(card, {
  context: 'characteristic', requestedCardType: 'spell', chosenSide: 'top'
}).status, 'not-applicable');
assert.equal(resolveTwinpactReference(card, {
  context: 'game-name', chosenSide: 'bottom', chooserRole: 'effect-user'
}).name, 'Example Flame');
assert.equal(resolveTwinpactReference(card, {
  context: 'deckbuilding', chosenSide: 'bottom'
}).status, 'invalid');

const alternate = {
  ...card,
  sides: [
    { id: 'top', name: 'Artifact Creature', cardTypes: ['creature', 'artifact'], cost: 4 },
    { id: 'bottom', name: 'Artifact Spell', cardTypes: ['spell', 'artifact'], cost: 2 }
  ]
};
assert.equal(resolveTwinpactReference(alternate, {
  context: 'characteristic', requestedCardType: 'artifact'
}).status, 'choice-required', 'shared card types require owner selection');
assert.equal(resolveTwinpactReference(alternate, {
  context: 'characteristic', requestedCardType: 'artifact', chosenSide: 'top', chooserRole: 'effect-user'
}).status, 'unsupported', 'an effect user cannot choose a Twinpact characteristic side for its owner');
assert.equal(resolveTwinpactReference(alternate, {
  context: 'characteristic', requestedCardType: 'artifact', chosenSide: 'top', chooserRole: 'owner'
}).status, 'resolved', 'the Twinpact owner chooses between eligible card types');
assert.equal(resolveTwinpactReference(card, {
  context: 'game-name', chosenSide: 'bottom', chooserRole: 'owner'
}).status, 'unsupported', 'game-name selection belongs to the effect user');

const invalid = { ...card, sides: [card.sides[0], { ...card.sides[1], id: 'top' }] };
assert.throws(() => getDeckConstructionName(invalid));

const officialRecord = {
  id: 'dm26ex4-032',
  name: '剛撃戦攻ドルゲーザ / ドンドン吸い込むナウ',
  twinpact: true,
  sides: [
    { name: '剛撃戦攻ドルゲーザ', type: 'クリーチャー', civilization: '水/自然', cost: '8', power: '9000', race: 'アースイーター/ジャイアント', abilities: ['W・ブレイカー'] },
    { name: 'ドンドン吸い込むナウ', type: '呪文', civilization: '水', cost: '4', power: '', race: '', abilities: ['S・トリガー'] }
  ]
};
const adapted = fromOfficialCardRecord(officialRecord);
assert.equal(adapted.status, 'resolved');
assert.equal(getDeckConstructionName(adapted.card), '剛撃戦攻ドルゲーザ / ドンドン吸い込むナウ');
assert.equal(resolveTwinpactReference(adapted.card, {
  context: 'characteristic', requestedCardType: 'spell'
}).characteristics.cost, '4');
assert.equal(resolveTwinpactReference(adapted.card, {
  context: 'game-name', isInBattleZoneAsCreature: true
}).name, '剛撃戦攻ドルゲーザ');
assert.equal(fromOfficialCardRecord({
  ...officialRecord,
  sides: [officialRecord.sides[0]]
}).status, 'unsupported', 'incomplete official data must fail closed');

process.stdout.write('AI Lab Twinpact tests: OK\\n');
