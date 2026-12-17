'use strict';

/**
 * Roles are per-match policies, not separate hard-coded AI species.
 * The actual decision policy will be connected after the rules engine exists.
 */

const MODES = Object.freeze({
  DEVELOPER: 'developer',
  COUNTER: 'counter',
  FREE: 'free'
});

const ROLE_PROFILES = Object.freeze({
  [MODES.DEVELOPER]: {
    id: MODES.DEVELOPER,
    label: '開発型',
    objective: '新しいデッキ・カード採用・勝ち筋を探索して検証する',
    priorities: ['探索の多様性', 'デッキ完成度', '対戦結果', '再現性'],
    rulePolicy: 'strict-official', ruleGateRequired: true, learningRequiresVerifiedRules: true
  },
  [MODES.COUNTER]: {
    id: MODES.COUNTER,
    label: '攻略型',
    objective: '相手の構築と戦術の弱点を分析し、対策を検証する',
    priorities: ['相手の脅威評価', '対策の有効性', 'プレイの安定性', '再現性'],
    rulePolicy: 'strict-official', ruleGateRequired: true, learningRequiresVerifiedRules: true
  },
  [MODES.FREE]: {
    id: MODES.FREE,
    label: '自由設定',
    objective: 'ユーザー指定の研究方針に従う',
    priorities: ['ユーザー指定目標', 'ルール適合', '検証結果'],
    rulePolicy: 'strict-official', ruleGateRequired: true, learningRequiresVerifiedRules: true
  }
});

function createMatchConfig({ playerA = MODES.DEVELOPER, playerB = MODES.COUNTER } = {}) {
  for (const [label, role] of [['A', playerA], ['B', playerB]]) {
    if (!ROLE_PROFILES[role]) throw new Error('Unknown role for player ' + label + ': ' + role);
  }
  return {
    playerA: { id: 'A', role: playerA },
    playerB: { id: 'B', role: playerB },
    swapFirstPlayer: true,
    recordDecisionTrace: true
  };
}

const api = { MODES, ROLE_PROFILES, createMatchConfig };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIAgents = api;
