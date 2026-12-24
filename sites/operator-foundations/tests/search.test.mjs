import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { createSearchIndex, highlightText, search } from '../src/search.js';

const siteDirectory = fileURLToPath(new URL('../', import.meta.url));
const projectDirectory = fileURLToPath(new URL('../../../', import.meta.url));
const content = JSON.parse(await readFile(join(siteDirectory, 'dist', 'content.json'), 'utf8'));
const queries = JSON.parse(await readFile(join(projectDirectory, 'docs', 'search', 'queries.json'), 'utf8'));
const index = createSearchIndex(content);

function responseFor(query, options = {}) {
  return search(index, query, { initialLimit: 6, perPage: 2, ...options });
}

function firstRelevantRank(query, acceptable, options) {
  return responseFor(query, options).results.findIndex((result) => acceptable.includes(result.hash)) + 1 || null;
}

test('build corpus preserves the complete guide structure and content states', () => {
  const sections = content.book.flatMap((entry) => entry.sections);
  assert.ok(content.guides.length > 0);
  assert.equal(index.records.length, content.guides.length + sections.length);
  assert.equal(new Set(index.records.map((record) => record.hash)).size, index.records.length);
  assert.ok(Math.max(...sections.map((section) => section.level)) >= 5);
  assert.ok(sections.every((section) => ['content', 'directory', 'outline'].includes(section.contentStatus)));
  assert.ok(sections.some((section) => section.contentStatus === 'directory' && section.searchText === ''));
  assert.ok(sections.every((section) => Array.isArray(section.searchSegments)));
  assert.ok(sections.every((section) => typeof section.searchText === 'string'));
  for (const entry of content.book) {
    const byId = new Map(entry.sections.map((section) => [section.id, section]));
    for (const section of entry.sections) {
      if (section.parentId) assert.ok(byId.has(section.parentId), section.id + ' parent must remain in the same chapter');
    }
  }
  const hashes = new Set(index.records.map((record) => record.hash));
  for (const hash of [
    '#ascendc/s-4.2.1',
    '#architecture/s-5.6.1',
    '#tiling/s-7.3.3',
    '#tools/s-9.1.3.2',
    '#tools/s-9.2.2.3',
  ]) assert.ok(hashes.has(hash), hash + ' should remain available');
});

test('all acceptance targets exist and the original 32-query contract passes', () => {
  const allHashes = new Set(index.records.map((record) => record.hash));
  for (const testCase of queries) {
    for (const hash of testCase.anyOf) assert.ok(allHashes.has(hash), hash + ' must exist');
  }
  const evaluated = queries.map((testCase) => {
    const rank = firstRelevantRank(testCase.query, testCase.anyOf);
    return { ...testCase, rank };
  });
  const top3 = evaluated.filter((result) => result.rank !== null && result.rank <= 3);
  const byK = evaluated.filter((result) => result.rank !== null && result.rank <= result.k);
  const k1 = evaluated.filter((result) => result.k === 1);
  const questions = evaluated.filter((result) =>
    result.group === '问法' && result.rank !== null && result.rank <= 3);
  const mrrAt3 = evaluated.reduce((sum, result) =>
    sum + (result.rank !== null && result.rank <= 3 ? 1 / result.rank : 0), 0) / evaluated.length;
  assert.ok(top3.length >= 29, 'top-three hits: ' + top3.length + '/32');
  assert.ok(byK.length >= 29, 'per-k hits: ' + byK.length + '/32');
  assert.ok(k1.every((result) => result.rank === 1), 'all k=1 cases must pass');
  assert.ok(questions.length >= 7, 'question top-three hits: ' + questions.length + '/8');
  assert.ok(mrrAt3 >= 0.75, 'MRR@3: ' + mrrAt3.toFixed(3));
});

test('navigation and identifier protections prevent number and model regressions', () => {
  const duplicateTwoOne = responseFor('2.1').results;
  assert.ok(duplicateTwoOne.some((result) => result.hash === '#transformer/s-2.1'));
  assert.ok(duplicateTwoOne.some((result) => result.hash === '#math/s-2.1'));
  assert.equal(responseFor('1.2.5').results[0]?.hash, '#models/s-1.2.5');
  assert.equal(responseFor('2.50').total, 0);
  assert.equal(responseFor('AscendC::DataCopyPadd').total, 0);
  assert.deepEqual(responseFor('A5').analysis.models, ['a5']);
  assert.equal(responseFor('A5').analysis.corrections.length, 0);
});

test('short identifiers do not match inside unrelated English words', () => {
  const cubeResults = responseFor('Cube').results.slice(0, 3);
  assert.ok(cubeResults.every((result) => result.hash !== '#ascendc/s-4.2.1'));
  assert.equal(responseFor('public').results.some((result) => result.hash === '#ascendc/s-4.2.1' &&
    result.matched.some((label) => normalizeLabel(label) === 'ub')), false);
  assert.equal(responseFor('double').results.some((result) => result.hash === '#ascendc/s-4.2.1' &&
    result.matched.some((label) => normalizeLabel(label) === 'ub')), false);
});

test('English correction and unfinished prefixes remain limited and explainable', () => {
  const corrected = responseFor('softmx 数值稳定');
  assert.equal(corrected.correction?.replacement, 'softmax');
  assert.ok(corrected.results.slice(0, 3).some((result) => result.hash === '#transformer/s-2.2.4'));
  const prefix = responseFor('til').results;
  assert.ok(prefix.some((result) => ['#tiling', '#tiling/s-7.1', '#transformer/s-2.5.3'].includes(result.hash)));
  assert.deepEqual(responseFor('softmx').analysis.models, []);
});

test('unseen rewrites generalize beyond the fixed acceptance set', () => {
  const rewrites = [
    ['片上统一缓冲区主要负责什么', ['#ascendc/s-4.2.1']],
    ['A5 的统一缓冲区域有多大', ['#architecture/s-5.5.5', '#architecture/s-5.6.1']],
    ['没有昇腾卡如何做 profiling', ['#tools/s-9.2.2.3']],
    ['搬运最后一块数据越界怎么办', ['#tiling/s-7.3.3', '#ascendc/s-4.5.2']],
    ['softmx 稳定吗', ['#transformer/s-2.2.4']],
  ];
  for (const [query, acceptable] of rewrites) {
    const rank = firstRelevantRank(query, acceptable);
    assert.ok(rank !== null && rank <= 3, query + ' should hit the top three, rank=' + rank);
  }
});

test('highlight mapping preserves original text and supports full-width and angle brackets', () => {
  const original = '条件 x < y，见 ２．５．４ 与 tl.load。';
  const segments = highlightText(original, ['<', '２．５．４', 'tl.load']);
  assert.equal(segments.map((segment) => segment.text).join(''), original);
  const marked = segments.filter((segment) => segment.marked).map((segment) => segment.text);
  assert.ok(marked.includes('<'));
  assert.ok(marked.includes('２．５．４'));
  assert.ok(marked.includes('tl.load'));
});

test('pure query calculation stays below the representative mobile budget', () => {
  for (let index = 0; index < 2; index++) {
    for (const testCase of queries) responseFor(testCase.query);
  }
  const timings = [];
  for (let round = 0; round < 12; round++) {
    for (const testCase of queries) {
      const start = performance.now();
      responseFor(testCase.query);
      timings.push(performance.now() - start);
    }
  }
  timings.sort((left, right) => left - right);
  const p95 = timings[Math.floor(timings.length * 0.95)];
  assert.ok(p95 < 30, 'pure query P95 should stay below 30 ms, got ' + p95.toFixed(2));
});

function normalizeLabel(value) {
  return value.normalize('NFKC').toLowerCase();
}
