'use strict';

// The only supported AI action-selection boundary.
// A rules-engine adapter must return a verified legal-action evaluation;
// strategy may rank only those verified actions and cannot create/alter one.
const { CURRENT_RULE_VERSION, authorizeDecision } = require('./rule-guard');
const { ROLE_PROFILES } = require('./agent-profiles');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function stop(reason, details = {}) {
  return { status: 'unsupported', selectedAction: null, reason, details };
}

function createDecisionPipeline({ evaluateLegalActions, scoreLegalActions } = {}) {
  if (typeof evaluateLegalActions !== 'function' || typeof scoreLegalActions !== 'function') {
    throw new TypeError('verified legal-action evaluator and strategy scorer are required');
  }

  return function decide({ profileId, state, playerId, stateFingerprint, context = {} } = {}) {
    const profile = ROLE_PROFILES[profileId];
    if (!profile || profile.rulePolicy !== 'strict-official' ||
        profile.ruleGateRequired !== true || profile.learningRequiresVerifiedRules !== true) {
      return stop('AI profile is missing the mandatory strict official rule policy', { profileId: profileId || null });
    }
    if (!state || typeof state !== 'object' || typeof playerId !== 'string' || !playerId ||
        typeof stateFingerprint !== 'string' || !stateFingerprint) {
      return stop('state, playerId, and stateFingerprint are required');
    }
    if (state.rulesVersion !== CURRENT_RULE_VERSION) {
      return stop('game state does not use the current official rules version', {
        expectedRuleVersion: CURRENT_RULE_VERSION,
        actualRuleVersion: state.rulesVersion || null
      });
    }

    let evaluation;
    try {
      evaluation = evaluateLegalActions({
        state: clone(state),
        playerId,
        stateFingerprint,
        ruleVersion: CURRENT_RULE_VERSION
      });
    } catch (error) {
      return stop('legal-action evaluation failed', { message: error && error.message || String(error) });
    }
    if (!evaluation || evaluation.status !== 'verified' ||
        evaluation.ruleVersion !== CURRENT_RULE_VERSION ||
        evaluation.stateFingerprint !== stateFingerprint ||
        typeof evaluation.rulesEngineVersion !== 'string' || !evaluation.rulesEngineVersion ||
        !Array.isArray(evaluation.actions)) {
      return stop('legal-action evaluator did not provide a verified, version-matched result');
    }

    const seen = new Set();
    const authorized = [];
    const rejected = [];
    for (const candidate of evaluation.actions) {
      if (!candidate || typeof candidate.id !== 'string' || !candidate.id ||
          seen.has(candidate.id) || candidate.legality !== 'legal' ||
          !candidate.action || typeof candidate.action !== 'object' ||
          !candidate.ruleEvidence || candidate.ruleEvidence.actionId !== candidate.id) {
        return stop('legal-action evaluator returned a malformed or ambiguous candidate', {
          candidateId: candidate && candidate.id || null
        });
      }
      seen.add(candidate.id);
      const gate = authorizeDecision({
        evidence: candidate.ruleEvidence,
        actionId: candidate.id
      });
      if (!gate.allowed) {
        rejected.push({ actionId: candidate.id, reason: gate.reason, details: gate.details });
        continue;
      }
      authorized.push({
        id: candidate.id,
        action: clone(candidate.action),
        ruleEvidence: gate
      });
    }

    if (authorized.length === 0) {
      return stop('no action passed official rule verification', { rejectedActions: rejected });
    }

    let selection;
    try {
      selection = scoreLegalActions({
        profile: clone(profile),
        state: clone(state),
        playerId,
        legalActions: authorized.map(item => ({ id: item.id, action: clone(item.action) })),
        context: clone(context)
      });
    } catch (error) {
      return stop('strategy scoring failed', { message: error && error.message || String(error) });
    }
    const selectedId = typeof selection === 'string'
      ? selection
      : selection && selection.actionId;
    const selected = authorized.find(item => item.id === selectedId);
    if (!selected) {
      return stop('strategy attempted to select an action outside the verified legal-action set', {
        selectedActionId: selectedId || null,
        authorizedActionIds: authorized.map(item => item.id)
      });
    }

    return {
      status: 'selected',
      selectedAction: clone(selected.action),
      selectedActionId: selected.id,
      ruleVersion: CURRENT_RULE_VERSION,
      rulesEngineVersion: evaluation.rulesEngineVersion,
      stateFingerprint,
      ruleEvidence: clone(selected.ruleEvidence),
      authorizedActionIds: authorized.map(item => item.id),
      rejectedActions: rejected
    };
  };
}

const api = { createDecisionPipeline };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIDecisionPipeline = api;
