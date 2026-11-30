import test from 'node:test';
import assert from 'node:assert/strict';
import { CLAIMANT_STATUS, CONFIDENCE, MATCH_REASONS } from '../src/claimLabels.js';

test('claimant sees generic verification outcomes without answer-level feedback', () => {
  assert.equal(CLAIMANT_STATUS.auto_failed, 'Not verified');
  assert.equal(CLAIMANT_STATUS.under_review, 'Under review');
  assert.doesNotMatch(CLAIMANT_STATUS.auto_failed, /score|correct|wrong|answer/i);
  assert.doesNotMatch(CLAIMANT_STATUS.under_review, /score|correct|wrong|answer/i);
});

test('match labels expose confidence bands and generic reasons, not numeric scores', () => {
  assert.deepEqual(Object.keys(CONFIDENCE).sort(), ['high', 'low', 'medium']);
  assert.ok(Object.keys(MATCH_REASONS).length > 0);
  for (const label of Object.values(CONFIDENCE)) {
    assert.doesNotMatch(label, /\d|score/i);
  }
});
