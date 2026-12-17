'use strict';

// Aggregates domain-specific legal-action evaluators behind one fail-closed
// boundary. This is orchestration, not a card-text interpreter or rules engine.
const { CURRENT_RULE_VERSION, authorizeDecision } = require('../ai/rule-guard');

const DOMAIN_NAMES = Object.freeze([
  'turn', 'deck-play', 'mana', 'attack', 'block', 'battle',
  'shield-break', 'trigger', 'replacement', 'continuous-effects', 'special-cards'
]);

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function unsupported(reason, details = {}) {
  return { status: 'unsupported', reason, details, actions: [] };
}

function createLegalActionEvaluator({
  discoverRequiredDomains,
  domainEvaluators,
  rulesEngineVersion
} = {}) {
  if (typeof discoverRequiredDomains !== 'function' ||
      !domainEvaluators || typeof domainEvaluators !== 'object' ||
      typeof rulesEngineVersion !== 'string' || !rulesEngineVersion) {
    throw new TypeError('required-domain discovery, domain evaluators, and rulesEngineVersion are required');
  }

  return function evaluateLegalActions({ state, playerId, stateFingerprint, ruleVersion } = {}) {
    if (!state || typeof state !== 'object' || typeof playerId !== 'string' || !playerId ||
        typeof stateFingerprint !== 'string' || !stateFingerprint) {
      return unsupported('state, playerId, and stateFingerprint are required');
    }
    if (ruleVersion !== CURRENT_RULE_VERSION || state.rulesVersion !== CURRENT_RULE_VERSION) {
      return unsupported('requested or game-state rule version is not the active official version', {
        expectedRuleVersion: CURRENT_RULE_VERSION,
        requestedRuleVersion: ruleVersion || null,
        stateRuleVersion: state.rulesVersion || null
      });
    }

    let discovery;
    try {
      discovery = discoverRequiredDomains({
        state: clone(state), playerId, stateFingerprint,
        ruleVersion: CURRENT_RULE_VERSION
      });
    } catch (error) {
      return unsupported('required-domain discovery failed', {
        message: error && error.message || String(error)
      });
    }
    if (!discovery || discovery.status !== 'verified' ||
        discovery.ruleVersion !== CURRENT_RULE_VERSION ||
        discovery.stateFingerprint !== stateFingerprint ||
        !Array.isArray(discovery.requiredDomains) ||
        discovery.requiredDomains.length === 0 ||
        !discovery.coverageEvidence ||
        discovery.coverageEvidence.actionId !== 'required-domain-discovery') {
      return unsupported('required-domain discovery is not verified or is incomplete');
    }
    const discoveryGate = authorizeDecision({
      evidence: discovery.coverageEvidence,
      actionId: 'required-domain-discovery'
    });
    if (!discoveryGate.allowed) {
      return unsupported('required-domain discovery failed the official rule gate', discoveryGate);
    }

    const required = discovery.requiredDomains;
    if (new Set(required).size !== required.length ||
        required.some(name => !DOMAIN_NAMES.includes(name))) {
      return unsupported('required-domain list contains duplicates or unknown domains', {
        requiredDomains: required
      });
    }

    const aggregate = [];
    const seenIds = new Set();
    const domainAudit = [];
    for (const domain of required) {
      const evaluator = domainEvaluators[domain];
      if (typeof evaluator !== 'function') {
        return unsupported('a required legal-action domain has no evaluator', { domain });
      }
      let result;
      try {
        result = evaluator({
          state: clone(state), playerId, stateFingerprint,
          ruleVersion: CURRENT_RULE_VERSION, domain
        });
      } catch (error) {
        return unsupported('domain evaluator failed', {
          domain, message: error && error.message || String(error)
        });
      }
      if (!result || result.status !== 'verified' ||
          result.completeness !== 'complete' ||
          result.ruleVersion !== CURRENT_RULE_VERSION ||
          result.stateFingerprint !== stateFingerprint ||
          result.rulesEngineVersion !== rulesEngineVersion ||
          !Array.isArray(result.actions) ||
          !result.coverageEvidence ||
          result.coverageEvidence.actionId !== 'domain:' + domain) {
        return unsupported('required domain did not return a complete, verified evaluation', { domain });
      }
      const coverage = authorizeDecision({
        evidence: result.coverageEvidence,
        actionId: 'domain:' + domain
      });
      if (!coverage.allowed) {
        return unsupported('domain coverage failed the official rule gate', {
          domain, gate: coverage
        });
      }

      for (const candidate of result.actions) {
        if (!candidate || typeof candidate.id !== 'string' || !candidate.id ||
            seenIds.has(candidate.id) || candidate.legality !== 'legal' ||
            !candidate.action || typeof candidate.action !== 'object' ||
            Array.isArray(candidate.action) ||
            !candidate.ruleEvidence || candidate.ruleEvidence.actionId !== candidate.id) {
          return unsupported('domain returned a malformed, duplicate, or non-legal action candidate', {
            domain, actionId: candidate && candidate.id || null
          });
        }
        const gate = authorizeDecision({
          evidence: candidate.ruleEvidence,
          actionId: candidate.id
        });
        if (!gate.allowed) {
          return unsupported('a purported legal action failed official rule verification', {
            domain, actionId: candidate.id, gate
          });
        }
        seenIds.add(candidate.id);
        aggregate.push({
          id: candidate.id,
          legality: 'legal',
          action: clone(candidate.action),
          ruleEvidence: clone(candidate.ruleEvidence),
          sourceDomain: domain
        });
      }
      domainAudit.push({
        domain,
        status: 'verified',
        completeness: 'complete',
        actionCount: result.actions.length,
        coverageEvidence: coverage
      });
    }

    return {
      status: 'verified',
      ruleVersion: CURRENT_RULE_VERSION,
      rulesEngineVersion,
      stateFingerprint,
      evaluatedDomains: [...required],
      domainAudit,
      actions: aggregate
    };
  };
}

const api = { DOMAIN_NAMES, createLegalActionEvaluator };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAILegalActionEngine = api;
