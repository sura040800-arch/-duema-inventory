'use strict';

// Rule-specific evaluator for Comprehensive Rules 608.4–608.5.
// This is deliberately narrow: it resolves explicit ability-ignore targets only.
// It does not discover card effects, update the full game state, or infer targets.
const { CURRENT_RULE_VERSION, authorizeDecision } = require('../ai/rule-guard');

function unsupported(reason, details = {}) {
  return { status: 'unsupported', reason, details };
}

function resolveAbilityIgnoreInteractions({ elements, effects, ruleEvidence } = {}) {
  const authorization = authorizeDecision({
    actionId: 'resolve-ability-ignore-608.4-608.5',
    evidence: ruleEvidence
  });
  if (!authorization.allowed) {
    return unsupported('official rule gate rejected ability-ignore evaluation', authorization);
  }
  if (authorization.ruleVersion !== CURRENT_RULE_VERSION ||
      !authorization.sections.includes('608.4') ||
      !authorization.sections.includes('608.5')) {
    return unsupported('verified evidence must cover both rules 608.4 and 608.5');
  }
  if (!Array.isArray(elements) || !Array.isArray(effects)) {
    return unsupported('elements and effects arrays are required');
  }

  const elementById = new Map();
  for (const element of elements) {
    if (!element || typeof element.id !== 'string' || !element.id ||
        !Number.isInteger(element.battleZoneEntryOrder) ||
        !Array.isArray(element.abilities)) {
      return unsupported('each element requires id, battleZoneEntryOrder, and abilities');
    }
    if (elementById.has(element.id)) return unsupported('duplicate element id', { elementId: element.id });
    const abilityIds = new Set();
    for (const ability of element.abilities) {
      if (!ability || typeof ability.id !== 'string' || !ability.id || abilityIds.has(ability.id)) {
        return unsupported('each element ability requires a unique id', { elementId: element.id });
      }
      abilityIds.add(ability.id);
    }
    elementById.set(element.id, element);
  }

  const effectById = new Map();
  for (const effect of effects) {
    if (!effect || typeof effect.id !== 'string' || !effect.id ||
        effectById.has(effect.id) ||
        effect.kind !== 'ignore-element-abilities' ||
        !['element', 'spell'].includes(effect.sourceKind) ||
        typeof effect.sourceId !== 'string' || !effect.sourceId ||
        !Number.isInteger(effect.originOrder) ||
        !Array.isArray(effect.targetElementIds) ||
        effect.targetElementIds.length === 0 ||
        new Set(effect.targetElementIds).size !== effect.targetElementIds.length ||
        effect.targetElementIds.some(id => !elementById.has(id))) {
      return unsupported('effect descriptor is incomplete, duplicated, or has unresolved targets', {
        effectId: effect && effect.id || null
      });
    }
    if (effect.sourceKind === 'element') {
      const source = elementById.get(effect.sourceId);
      if (!source || !source.abilities.some(ability => ability.id === effect.sourceAbilityId)) {
        return unsupported('element-sourced effect must identify an existing source ability', {
          effectId: effect.id, sourceId: effect.sourceId
        });
      }
      if (effect.originOrder !== source.battleZoneEntryOrder) {
        return unsupported('element effect originOrder must equal its source battle-zone entry order', {
          effectId: effect.id
        });
      }
    } else if (typeof effect.sourceAbilityId !== 'string' || !effect.sourceAbilityId) {
      return unsupported('spell-sourced effect must identify the resolving spell ability', { effectId: effect.id });
    }
    effectById.set(effect.id, effect);
  }

  // 608.5: detect two-way suppression. Only a pair with a comparable,
  // explicit origin order can be resolved here. More complex graphs fail closed.
  const suppressedEffectIds = new Set();
  const mutualPairs = [];
  for (let i = 0; i < effects.length; i += 1) {
    for (let j = i + 1; j < effects.length; j += 1) {
      const a = effects[i];
      const b = effects[j];
      if (a.sourceId === b.sourceId) continue;
      const aSuppressesB = a.targetElementIds.includes(b.sourceId) && b.sourceKind === 'element';
      const bSuppressesA = b.targetElementIds.includes(a.sourceId) && a.sourceKind === 'element';
      if (!aSuppressesB || !bSuppressesA) continue;
      if (a.originOrder === b.originOrder) {
        return unsupported('608.5 precedence is ambiguous because both effects have the same origin order', {
          effectIds: [a.id, b.id]
        });
      }
      const later = a.originOrder > b.originOrder ? a : b;
      suppressedEffectIds.add(later.id);
      mutualPairs.push({
        effectIds: [a.id, b.id],
        winningEffectId: later.id === a.id ? b.id : a.id,
        ignoredEffectId: later.id
      });
    }
  }

  // Do not guess at three-or-more-effect suppression cycles.
  if (suppressedEffectIds.size > 0) {
    for (const effect of effects) {
      if (suppressedEffectIds.has(effect.id)) continue;
      for (const other of effects) {
        if (effect.id === other.id || suppressedEffectIds.has(other.id)) continue;
        if (effect.targetElementIds.includes(other.sourceId) &&
            other.targetElementIds.includes(effect.sourceId) &&
            !mutualPairs.some(pair => pair.effectIds.includes(effect.id) && pair.effectIds.includes(other.id))) {
          return unsupported('overlapping ability-ignore interaction graph is outside the verified 608.5 pair model');
        }
      }
    }
  }

  const activeEffects = effects.filter(effect => !suppressedEffectIds.has(effect.id));
  const ignoredElementIds = new Set();
  for (const effect of activeEffects) {
    for (const targetId of effect.targetElementIds) ignoredElementIds.add(targetId);
  }

  const ignoredAbilities = [];
  for (const element of elements) {
    if (!ignoredElementIds.has(element.id)) continue;
    for (const ability of element.abilities) {
      ignoredAbilities.push({ elementId: element.id, abilityId: ability.id });
    }
  }

  // 608.4: an effect remains active even when it ignores the ability that
  // generated that same effect. Report this explicitly for audit/replay.
  const selfIgnoredSourceAbilities = activeEffects
    .filter(effect => effect.sourceKind === 'element' &&
      effect.targetElementIds.includes(effect.sourceId))
    .map(effect => ({ effectId: effect.id, sourceId: effect.sourceId, abilityId: effect.sourceAbilityId }));

  return {
    status: 'ok',
    ruleVersion: CURRENT_RULE_VERSION,
    activeEffectIds: activeEffects.map(effect => effect.id),
    suppressedEffectIds: [...suppressedEffectIds],
    ignoredElementIds: [...ignoredElementIds],
    ignoredAbilities,
    selfIgnoredSourceAbilities,
    mutualPairs
  };
}

const api = { resolveAbilityIgnoreInteractions };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIAbilityIgnore = api;
