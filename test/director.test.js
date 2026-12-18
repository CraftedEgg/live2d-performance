import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDirectionInput,
  createDirector,
  extractFirstJsonObject,
  parseDirectionResponse,
  requestPerformance,
} from '../dist/director.js';
import { PerformanceDirectionFailure } from '../dist/performance.js';
import { parseShape, shapeToJson } from '../dist/shape.js';

const validShape = {
  ms: 1400,
  tracks: { ParamAngleX: [[0, 0], [0.3, -0.3], [0.7, -0.28], [1, 0]] },
};

test('buildDirectionInput: wraps beat/intensity/say in untrusted_line', () => {
  const input = buildDirectionInput({ semantic: 'glance_away', intensity: 0.62, line: '我……其实有一点点在意。' });
  assert.ok(input.startsWith('<untrusted_line>'));
  assert.ok(input.endsWith('</untrusted_line>'));
  const data = JSON.parse(input.slice(16, -17));
  assert.equal(data.beat, 'glance_away');
  assert.equal(data.intensity, '0.62');
  assert.equal(data.say, '我……其实有一点点在意。');
  assert.equal('similar' in data, false);
});

test('buildDirectionInput: blank line omitted', () => {
  for (const blank of [null, '', '   ']) {
    const input = buildDirectionInput({ semantic: 'nod', intensity: 1, line: blank });
    assert.equal(input.includes('say'), false);
  }
});

test('buildDirectionInput: seed adds similar + similarity', () => {
  const seed = parseShape(validShape);
  const input = buildDirectionInput({ semantic: 'glance_away', intensity: 1, seed, similarity: 0.42 });
  const data = JSON.parse(input.slice(16, -17));
  assert.equal(data.similarity, '0.42');
  assert.ok(parseShape(data.similar));
  assert.deepEqual(data.similar, shapeToJson(seed));
});

test('extractFirstJsonObject: finds object inside prose/fences', () => {
  const text = '好的，我这样演：\n```json\n{"ms":1400,"tracks":{}}\n```\n就这样。';
  const obj = extractFirstJsonObject(text);
  assert.ok(obj);
  assert.equal(obj.ms, 1400);
});

test('extractFirstJsonObject: no json -> null', () => {
  assert.equal(extractFirstJsonObject('我觉得她应该害羞一下。'), null);
  assert.equal(extractFirstJsonObject(''), null);
});

test('parseDirectionResponse: valid shape', () => {
  const shape = parseDirectionResponse(JSON.stringify(validShape));
  assert.ok(shape);
  assert.equal(shape.ms, 1400);
});

test('parseDirectionResponse: throws no json / shape rejected', () => {
  assert.throws(
    () => parseDirectionResponse('没有 JSON'),
    (e) => e instanceof PerformanceDirectionFailure && e.reason === 'no json',
  );
  const bad = JSON.stringify({ ms: 1400, tracks: { ParamAngleX: [[0, 0], [0.5, -0.6], [1, -0.6]] } });
  assert.throws(
    () => parseDirectionResponse(bad),
    (e) => e instanceof PerformanceDirectionFailure && e.reason === 'shape rejected',
  );
});

test('requestPerformance calls complete with system+user and parses reply', async () => {
  let seen = null;
  const shape = await requestPerformance({
    complete: async ({ system, user }) => {
      seen = { system, user };
      return JSON.stringify(validShape);
    },
    direction: 'DIR',
    semantic: 'glance_away',
    intensity: 1,
    line: '我……',
  });
  assert.ok(shape);
  assert.equal(seen.system, 'DIR');
  assert.ok(seen.user.startsWith('<untrusted_line>'));
});

test('createDirector adapts to CompanionPerformance director signature', async () => {
  const director = createDirector({
    complete: async () => JSON.stringify(validShape),
    direction: 'DIR',
  });
  const shape = await director({ semantic: 'x', intensity: 1, seed: null, similarity: 0, line: null });
  assert.ok(shape);
});
