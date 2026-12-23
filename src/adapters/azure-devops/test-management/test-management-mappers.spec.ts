import { describe, expect, it } from 'vitest';
import { readNumber, toTestPoint, toTestResult, toTestRun } from './test-management-mappers.js';

it('preserves detailed run change markers and ignores unusable markers', () => {
  expect(toTestRun({ id: 10, revision: '3', lastUpdatedDate: '2026-10-15T10:00:00Z' }, 1))
    .toMatchObject({ revision: 3, lastUpdatedDate: '2026-10-15T10:00:00Z' });
  const invalid = toTestRun({ id: 10, revision: 'invalid', lastUpdatedDate: 'not-a-date' }, 1);
  expect(invalid).not.toHaveProperty('revision');
  expect(invalid).not.toHaveProperty('lastUpdatedDate');
});
describe('shared Azure test mappings', () => {
  it('preserves explicit result completion and never infers it when absent', () => {
    const raw = { id: 5, testRun: { id: 10 }, testCase: { id: 201 }, outcome: 'Passed' };
    expect(toTestResult(raw)).not.toHaveProperty('state');
    expect(toTestResult({ ...raw, state: 'Completed' })).toMatchObject({ state: 'Completed' });
  });
  it('only supplies a missing run plan when its caller has a filtered plan scope', () => {
    expect(toTestRun({ id: '10', state: 'Completed' })).toBeNull();
    expect(toTestRun({ id: '10', state: 'Completed' }, 1)).toMatchObject({ runId: 10, planId: 1 });
    expect(toTestRun({ id: '10', plan: { id: '2' } }, 1)?.planId).toBe(2);
  });
  it('preserves cleared execution references and reset state from a point', () => {
    expect(toTestPoint({ id: '21', testCase: { id: '201' }, state: 'Ready', outcome: 'Unspecified',
      lastTestRun: { id: '0' }, lastResult: { id: '0' } }, 5)).toMatchObject({ pointId: 21, workItemId: 201,
      suiteId: 5, pointState: 'Ready', lastOutcome: 'Unspecified', lastRunId: 0, lastResultId: 0 });
  });
  it('prefers work-item ID over an unrelated internal test-case reference', () => {
    expect(toTestResult({ id: 5, testRun: { id: 10 }, testCase: { id: 201 }, testCaseReferenceId: 999,
      testPoint: { id: 21 }, outcome: 'Passed' })).toMatchObject({ workItemId: 201, suiteId: null, pointId: 21 });
  });
  it('reads executor, duration and assigned tester only when Azure supplies them', () => {
    const raw = { id: 5, testRun: { id: 10 }, testCase: { id: 201 }, outcome: 'Passed' };
    expect(toTestResult({ ...raw, runBy: { displayName: ' Anna Muster ' }, durationInMs: 1500 }))
      .toMatchObject({ runBy: 'Anna Muster', durationMs: 1500 });
    const bare = toTestResult({ ...raw, runBy: { displayName: '' }, durationInMs: -1 });
    expect(bare).not.toHaveProperty('runBy');
    expect(bare).not.toHaveProperty('durationMs');
    expect(toTestResult({ ...raw, durationInMs: 0 })).not.toHaveProperty('durationMs');
    expect(toTestPoint({ id: 21, testCase: { id: 201 }, assignedTo: { displayName: 'Ben' } }, 5)).toMatchObject({ tester: 'Ben' });
    expect(toTestPoint({ id: 21, testCase: { id: 201 }, tester: { displayName: 'Clara' } }, 5)).toMatchObject({ tester: 'Clara' });
    expect(toTestPoint({ id: 21, testCase: { id: 201 } }, 5)).not.toHaveProperty('tester');
  });
  it.each([undefined, null, '', ' ', 'unknown', Infinity])('does not infer numeric identity from %s', value => {
    expect(readNumber(value)).toBeNull();
  });
});
