import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { summarizeCorpus, summarizeRanks } from './search-metrics.mjs';
import { createSearchIndex, highlightText, normalizeText, search } from '../src/search.js';
import {
  applyContentStatus,
  deriveGuideRoutes,
  deriveSourceCorpus,
  formatTableRow,
  validateCorpusIntegrity,
  validatePageStructure,
  validateSearchTerms,
} from '../search-validation.mjs';

const siteDirectory = fileURLToPath(new URL('../', import.meta.url));
const projectDirectory = fileURLToPath(new URL('../../../', import.meta.url));
const content = JSON.parse(await readFile(join(siteDirectory, 'dist', 'content.json'), 'utf8'));
const sourceText = await readFile(join(projectDirectory, 'AscendC算子学习指导.md'), 'utf8');
const guidesText = await readFile(join(siteDirectory, 'guides.md'), 'utf8');
const index = createSearchIndex(content);

function response(query, options = {}) {
  return search(index, query, { initialLimit: 6, perPage: 2, ...options });
}

function firstHashes(result, count = 3) {
  return result.results.slice(0, count).map((item) => item.hash);
}

function fixtureContent(text = 'needle') {
  const segments = [{ kind: 'paragraph', start: 0, end: text.length }];
  const pages = [1, 2, 3].map((page) => ({
    id: 's-' + page,
    title: page + ' Page',
    level: 3,
    parentId: null,
    isPage: true,
    searchText: text,
    searchSegments: segments,
    contentStatus: 'content',
  }));
  const sections = [...pages];
  for (const page of pages) {
    for (let anchor = 1; anchor <= 24; anchor++) {
      sections.push({
        id: 's-' + Number(page.id.slice(2)) + '.' + anchor,
        title: page.id.slice(2) + '.' + anchor + ' Needle',
        level: 4,
        parentId: page.id,
        isPage: false,
        searchText: text,
        searchSegments: segments,
        contentStatus: 'content',
      });
    }
  }
  return {
    guides: [{
      id: 'guide',
      title: 'Guide',
      summary: '',
      intro: '',
      topics: {},
      table: [['A', 'B'], ['---', '---']],
      exercise: ['Question', 'Answer'],
    }],
    book: [{ title: 'Book', sections, searchText: '', searchSegments: [] }],
    searchTerms: {
      version: 1,
      aliases: [{ id: 'needle', terms: ['needle'] }],
      intents: [],
      rules: [],
      recommendations: [],
    },
  };
}

function minimalTerms(overrides = {}) {
  return {
    version: 1,
    aliases: [{ id: 'ub', terms: ['UB'] }],
    intents: [],
    rules: [],
    recommendations: [],
    ...overrides,
  };
}

test('R01 keeps every valid result and limits diversity only in the initial six', () => {
  const fixture = fixtureContent();
  const searchIndex = createSearchIndex(fixture);
  const result = search(searchIndex, 'needle', { initialLimit: 6, perPage: 2 });
  assert.equal(result.total, 75);
  assert.equal(result.results.length, result.total);
  assert.equal(new Set(result.results.map((item) => item.hash)).size, result.total);
  const initialPageCounts = new Map();
  for (const item of result.results.slice(0, 6)) {
    initialPageCounts.set(item.pageId, (initialPageCounts.get(item.pageId) ?? 0) + 1);
  }
  assert.ok([...initialPageCounts.values()].every((count) => count <= 2));
  assert.equal(result.results.find((item) => item.hash === '#guide/s-1.1').pageId, '#guide/s-1');
  assert.equal(result.results.find((item) => item.hash === '#guide/s-2.1').pageId, '#guide/s-2');

  const navigationFixture = {
    guides: [{
      id: 'nav-guide',
      title: 'Guide',
      summary: '',
      intro: '',
      topics: {},
      table: [['A', 'B'], ['---', '---']],
      exercise: ['Question', 'Answer'],
    }],
    book: [{
      title: 'Guide',
      searchText: '',
      searchSegments: [],
      sections: [
        {
          id: 's-1',
          title: '1 Page',
          level: 3,
          parentId: null,
          isPage: true,
          searchText: '',
          searchSegments: [],
          contentStatus: 'directory',
        },
        {
          id: 's-2.1-a',
          title: '2.1 Alpha',
          level: 4,
          parentId: 's-1',
          isPage: false,
          searchText: 'Alpha',
          searchSegments: [{ kind: 'paragraph', start: 0, end: 5 }],
          contentStatus: 'content',
        },
        {
          id: 's-2.1-b',
          title: '2.1 Beta',
          level: 4,
          parentId: 's-1',
          isPage: false,
          searchText: 'Beta',
          searchSegments: [{ kind: 'paragraph', start: 0, end: 4 }],
          contentStatus: 'content',
        },
        {
          id: 's-1.1',
          title: '1.1 Definition',
          level: 4,
          parentId: 's-1',
          isPage: false,
          searchText: '定义',
          searchSegments: [{ kind: 'paragraph', start: 0, end: 2 }],
          contentStatus: 'content',
        },
      ],
    }],
    searchTerms: {
      version: 1,
      aliases: [],
      intents: [{ id: 'definition', terms: ['定义'] }],
      rules: [],
      recommendations: [],
    },
  };
  const navigationResult = search(createSearchIndex(navigationFixture), '2.1 定义',
    { initialLimit: 6, perPage: 2 });
  assert.equal(navigationResult.results[0].group, 'navigation');
  assert.equal(navigationResult.results[1].group, 'navigation');
  assert.ok(navigationResult.results.slice(0, 6).some((item) => item.hash === '#nav-guide/s-1.1'),
    'navigation results must not consume the reading-page diversity slots');
});

test('R02 indexes architecture numbers, hardware models, values and standalone intent', () => {
  assert.ok(firstHashes(response('2201')).includes('#architecture/s-5.3'));
  assert.ok(firstHashes(response('3510')).includes('#architecture/s-5.5'));
  for (const query of ['910B', '910C', '32B', '容量']) assert.ok(response(query).total > 0, query);
  assert.ok(['#tiling/s-7.2.1', '#architecture/s-5.3.3']
    .includes(response('192KB').results[0]?.hash));
  assert.ok(['#architecture/s-5.5.5', '#tiling/s-7.2.1']
    .includes(response('256KB').results[0]?.hash));
  assert.equal(response('2.50').total, 0);
  assert.ok(firstHashes(response('2.1'), 3).includes('#transformer/s-2.1'));
  assert.ok(firstHashes(response('2.1'), 3).includes('#math/s-2.1'));
});

test('S01 consumes complete model and unit spans without partial-token scoring', () => {
  for (const query of ['910B2', '910b2']) {
    const result = response(query);
    assert.notEqual(result.results[0]?.hash, '#models/s-1.3.1', query);
    assert.match(result.results[0]?.snippet ?? '', /910B2/i, query);
  }
  assert.equal(response('910B1').results[0]?.hash, '#tools/s-9.2.2.3');
  assert.equal(response('Ascend910B1').results[0]?.hash, '#tools/s-9.2.2.3');
  assert.equal(response('32').analysis.numericTokens[0]?.normalized, '32');
  assert.equal(response('132').analysis.numericTokens[0]?.normalized, '132');
  assert.equal(response('320').analysis.numericTokens[0]?.normalized, '320');
  assert.equal(response('192KB').total, response('192 KB').total);
  assert.ok(['#architecture/s-5.5.5', '#tiling/s-7.2.1']
    .includes(response('256 KB').results[0]?.hash));
  assert.deepEqual(response('32 B').analysis.numericTokens[0]?.normalized, '32b');
  assert.ok(response('UB 910B2').results.slice(0, 3).some((result) => /910B2/i.test(result.snippet)));
  assert.ok(response('A5 950DT UB').analysis.numericTokens.some((token) => token.normalized === '950dt'));

  const numericFixture = {
    guides: [{ id: 'numbers', title: 'Numbers', summary: '', intro: '', exercise: ['', ''] }],
    book: [{
      title: 'Numbers',
      searchText: '',
      searchSegments: [],
      sections: ['32', '132', '320'].map((value) => ({
        id: 's-' + value,
        title: value + ' value',
        level: 3,
        parentId: null,
        isPage: true,
        searchText: value,
        searchSegments: [{ kind: 'paragraph', start: 0, end: value.length }],
        contentStatus: 'content',
      })),
    }],
    searchTerms: minimalTerms({ aliases: [] }),
  };
  const numericIndex = createSearchIndex(numericFixture);
  assert.deepEqual(search(numericIndex, '32').results.map((result) => result.hash), ['#numbers/s-32']);
  assert.deepEqual(search(numericIndex, '132').results.map((result) => result.hash), ['#numbers/s-132']);
  assert.deepEqual(search(numericIndex, '320').results.map((result) => result.hash), ['#numbers/s-320']);
});

test('R03 applies device polarity, model and API constraints before exact grouping', () => {
  for (const query of ['没有NPU怎么采集', '没有 NPU 怎么采集性能', '无卡怎么采集']) {
    const hashes = firstHashes(response(query), 3);
    assert.equal(hashes[0], '#tools/s-9.2.2.3', query);
  }
  assert.equal(response('有 NPU 怎么上板采集').results[0]?.hash, '#tools/s-9.2.2.2');
  const noDeviceTest = response('没有NPU怎么测试');
  assert.notEqual(noDeviceTest.results[0]?.hash, '#tools/s-9.2.2.2');
  assert.ok(noDeviceTest.results.filter((item) => item.hash === '#tools/s-9.2.2.2')
    .every((item) => item.group !== 'exact' && item.group !== 'recommended'));
  for (const query of ['A2 UB', 'A5 UB', 'a2 ub']) {
    assert.ok(['#architecture/s-5.3.3', '#architecture/s-5.6.1', '#architecture/s-5.5.5']
      .includes(response(query).results[0]?.hash), query);
  }
  assert.ok(['#architecture/s-5.7.2', '#architecture/s-5.2.2']
    .includes(response('A5 UB GetCoreMemSize').results[0]?.hash));
  assert.notEqual(response('AscendC::DataCopyPad UB').results[0]?.hash, '#ascendc/s-4.2.1');
});

test('S02 handles short and action-level negation without reversing device intent', () => {
  for (const query of [
    '不上板怎么采集性能',
    '不需要NPU怎么采集性能',
    '不用NPU怎么采集',
    '不使用NPU怎么采集',
    '没NPU怎么采集',
    '没卡怎么采集',
    '没有板卡怎么采集',
    '非NPU怎么采集',
    '非 NPU 怎么采集',
    '非昇腾卡怎么采集',
    '不用上板怎么采集',
    '不需要真实 NPU 怎么采集',
    '有 NPU 但不想上板',
  ]) {
    assert.equal(response(query).results[0]?.hash, '#tools/s-9.2.2.3', query);
  }
  assert.equal(response('有 NPU 怎么上板采集').results[0]?.hash, '#tools/s-9.2.2.2');
  assert.equal(response('没有报错，怎么上板采集').results[0]?.hash, '#tools/s-9.2.2.2');
  for (const query of ['没有卡顿怎么上板采集', '没有设备报错怎么上板采集', '设备故障怎么上板采集']) {
    const result = response(query);
    assert.ok(!result.analysis.intents.includes('offline'), query);
    assert.notEqual(result.results[0]?.hash, '#tools/s-9.2.2.3', query);
  }
});

test('U01 distinguishes unavailable hardware from absence of errors', () => {
  for (const phrase of ['无需NPU', 'NPU 不可用', '板卡无法使用', '不能上板', '没法上板', '无法上板',
    '无须使用 npu', '不方便上板', '用不了 NPU', '不能用NPU', '不需要用到NPU',
    '没有NPU可用', '不支持上板', '没有真实 NPU 可用']) {
    const r = response(phrase + '怎么采集性能');
    assert.ok(r.analysis.intents.includes('offline'), phrase);
    assert.equal(r.results[0]?.hash, '#tools/s-9.2.2.3', phrase);
  }
  for (const phrase of ['没有 NPU 报错', '没有板卡故障', 'NPU 没有报错', '没有设备错误', '没有卡顿']) {
    const r = response(phrase + '，怎么上板采集');
    assert.ok(!r.analysis.intents.includes('offline'), phrase);
    assert.equal(r.results[0]?.hash, '#tools/s-9.2.2.2', phrase);
  }
});

test('U02 fills the complete group even if several hits share a reading page', () => {
  for (const complete of [3, 6, 8]) {
    const fixture = fixtureContent('needle');
    // All complete results are level-four anchors sharing the very same parent.
    for (const section of fixture.book[0].sections.slice(3, 3 + complete)) {
      section.searchText = 'needle second';
      section.searchSegments = [{ kind: 'paragraph', start: 0, end: section.searchText.length }];
    }
    const r = search(createSearchIndex(fixture), 'needle second', { initialLimit: 6, perPage: 2 });
    assert.equal(r.counts.complete, complete);
    assert.equal(new Set(r.results.slice(0, complete).map(hit => hit.pageId)).size, 1);
    assert.ok(r.results.every((item, i) => (i < complete) === (item.group !== 'partial')));
  }
  for (const q of ['msOpProf 命令', 'msOpProf NPU', 'msOpGen 参数', 'msOpGen 代码', 'msOpGen 仿真']) {
    const baseline = response(q);
    for (const initialLimit of [3, 6, 10]) {
      for (const perPage of [1, 2]) {
        const r = response(q, { initialLimit, perPage });
        assert.deepEqual(new Set(r.results.map(item => item.hash)), new Set(baseline.results.map(item => item.hash)));
        assert.ok(r.results.every((item, i) => (i < r.counts.complete) === (item.group !== 'partial')), q);
      }
    }
  }
});

test('U03 binds the requested memory level to its model column, including unknown values', () => {
  for (const [model, level, value] of [
    ['A5', 'L1', /512\s*KB/i], ['A3', 'L1', /512\s*KB/i], ['A5', 'L2', /128\s*MB/i],
    ['A3', 'L2', /未公开/], ['A5', 'L0A', /64\s*KB/i], ['A5', 'L0B', /64\s*KB/i],
    ['910B2', 'L0C', /128\s*KB/i],
  ]) {
    const q = model + ' ' + level + ' 容量';
    const first = response(q).results[0];
    assert.ok(first.snippet.includes(level) && first.snippet.includes(model), q + ' ' + first.snippet);
    assert.match(first.snippet, value, q);
    assert.match(first.anchorText, value, q);
    if (model === 'A3' && level === 'L2') assert.doesNotMatch(first.snippet, /\d+\s*[KM]B/i);
  }
});

test('U03 follows reordered model columns and excludes neighboring values', () => {
  for (const reverse of [false, true]) {
    const fixture = fixtureContent();
    const columns = [['990X1', '未公开'], ['990X2', '384 MB']];
    if (reverse) columns.reverse();
    const headers = ['层级', ...columns.map(pair => pair[0])];
    const cells = ['L2', ...columns.map(pair => pair[1])];
    const text = formatTableRow(headers, cells);
    fixture.book[0].sections = [{ ...fixture.book[0].sections[0], searchText: text,
      searchSegments: [{ kind: 'table', start: 0, end: text.length, table: { headers, cells } }] }];
    fixture.searchTerms = content.searchTerms;
    const corpus = createSearchIndex(fixture);
    for (const [model, expected] of columns) {
      const hit = search(corpus, model + ' L2 容量').results[0];
      assert.equal(hit.tableMatch.column, headers.indexOf(model));
      assert.equal(hit.snippet, 'L2；' + model + '：' + expected);
    }
  }
  for (const q of ['A5 L2缓存有多大', 'A5 L2 Cache 容量', 'A5 L2', 'A5 的 L2 缓存多大']) {
    assert.match(response(q).results[0].snippet, /128\s*MB/, q);
  }
});

test('U05 long identifiers stay searchable through the 20th character', () => {
  for (const api of ['MultiCoreMatmulTiling', 'LoadDataWithTranspose', 'aclnnAddCustomGetWorkspaceSize']) {
    const target = response(api).results[0].hash;
    for (let length = api.length; length >= 18; length--) {
      const q = api.slice(0, length);
      const result = response(q);
      assert.equal(result.correction, undefined, q);
      assert.ok(result.results.some(item => item.hash === target), q);
    }
  }
});

test('U06 API spelling case cannot change ranking, snippet or landing evidence', () => {
  for (const [topic, api] of [['NPU', 'GetCoreMemSize'], ['UB', 'SetFlag'], ['UB', 'GetCurNpuArch'],
    ['UB', 'AddCustomTilingData'], ['Tiling', 'SetTail'], ['Tiling', 'InitBuffer']]) {
    const query = name => response(topic + ' ' + name).results[0];
    const expected = query(api);
    for (const name of [api, api.toLowerCase(), api.toUpperCase(), api.slice(0, 3).toLowerCase() + api.slice(3)]) {
      const first = query(name);
      assert.equal(first.hash, expected.hash, name);
      assert.match(first.snippet, new RegExp(api, 'i'), name);
      assert.match(first.anchorText, new RegExp(api, 'i'), name);
    }
  }
});

test('U09 reports first hits separately from top-three and per-query k', () => {
  const rows = [1, 2, 3, 4, null].map(firstRelevantRank => ({ firstRelevantRank, k: 2 }));
  assert.deepEqual(summarizeRanks(rows), {
    queries: 5, top1Passed: 1, top3Passed: 3, kPassed: 2, mrrAt3: (1 + 1 / 2 + 1 / 3) / 5,
  });
  assert.equal(summarizeRanks(rows.slice(0, 1)).mrrAt3, 1);
});

test('U08 exposes every applied spelling change and restores all originals', () => {
  const q = 'softmx kernal basex';
  const r = response(q);
  assert.deepEqual(r.corrections.map(c => [c.original, c.replacement]), [['softmx', 'softmax'], ['kernal', 'kernel']]);
  assert.equal(r.ambiguousCorrections.length, 1);
  assert.deepEqual(response(q, { corrections: false }).corrections, []);
});

test('R05 corrections do not self-fire and corrected text participates in retrieval', () => {
  assert.equal(response('triton').correction, undefined);
  assert.equal(response('kernal').correction?.replacement, 'kernel');
  assert.ok(response('kernal').total > 0);
  assert.equal(response('tritn').correction?.replacement, 'triton');
  assert.ok(response('tritn').total > 0);
  assert.equal(response('softmx 数值稳定').correction?.replacement, 'softmax');
  assert.equal(response('softmx 数值稳定', { corrections: false }).correction, undefined);

  const ambiguousText = 'abcde abcde abfde abfde';
  const ambiguous = createSearchIndex({
    guides: [{ id: 'x', title: 'X', summary: '', intro: '', exercise: ['', ''] }],
    book: [{
      title: 'X',
      sections: [{
        id: 's-1',
        title: '1 X',
        level: 3,
        parentId: null,
        isPage: true,
        searchText: ambiguousText,
        searchSegments: [{ kind: 'paragraph', start: 0, end: ambiguousText.length }],
        contentStatus: 'content',
      }],
    }],
    searchTerms: minimalTerms(),
  });
  assert.equal(search(ambiguous, 'abxde').ambiguousCorrections.length, 1);
  assert.ok(search(ambiguous, 'abxde').ambiguousCorrections[0].alternatives.length >= 2);
});

test('R06 unfinished prefixes stay continuous and use the same matching rule for highlights', () => {
  for (const query of [
    'til', 'Til', 'TIL',
    'tili', 'Tili', 'TILIN',
    'tilin', 'tiling',
    'til?', 'Tili，',
  ]) {
    const result = response(query);
    assert.ok(result.total > 0, query);
    assert.equal(result.correction, undefined, query);
  }
  const prefixed = highlightText('Tiling', ['tili'], ['tili']);
  assert.ok(prefixed.some((segment) => segment.marked && segment.text === 'Tiling'));
  assert.equal(response('MAXUBSIZE').total, 0);
  assert.equal(response('MAXUBSIZE').correction, undefined);

  const unrelated = createSearchIndex({
    guides: [{ id: 'x', title: 'X', summary: '', intro: '', exercise: ['', ''] }],
    book: [{
      title: 'X',
      sections: [{
        id: 's-1',
        title: '1 X',
        level: 3,
        parentId: null,
        isPage: true,
        searchText: 'Cube double public',
        searchSegments: [{ kind: 'paragraph', start: 0, end: 18 }],
        contentStatus: 'content',
      }],
    }],
    searchTerms: minimalTerms(),
  });
  assert.equal(search(unrelated, 'UB').total, 0);
});

test('S06 CamelCase and dictionary substrings remain available as unfinished prefixes', () => {
  const sequences = [
    ['regis', 'regist', 'registe', 'register'],
    ['FlashAtt', 'flashatt', 'FlashAttention'],
    ['Dat', 'Data', 'DataC', 'DataCo', 'DataCop', 'DataCopy', 'DataCopyP', 'DataCopyPa', 'DataCopyPad'],
    ['GetC', 'GetCo', 'GetCor', 'GetCore', 'GetCoreM', 'GetCoreMe', 'GetCoreMemS', 'GetCoreMemSize'],
  ];
  for (const sequence of sequences) {
    for (const query of sequence) assert.ok(response(query).total > 0, query + ' should return prefix candidates');
  }
  assert.equal(response('regis').correction, undefined);
  assert.equal(response('FlashAtt').correction, undefined);
  assert.equal(response('DataCopyPa').correction, undefined);
  for (const query of ['DataCopyPad', 'datacopypad']) {
    const first = response(query).results[0];
    assert.ok(first);
    assert.match(first.snippet, /DataCopyPad/, query);
    assert.doesNotMatch(first.snippet, /DataCopyPadExtParams/, query);
  }
});

test('R07 specific topics and APIs outrank generic recommendations', () => {
  assert.equal(response('UB 是什么').results[0]?.hash, '#ascendc/s-4.2.1');
  assert.ok(['#architecture/s-5.3.3', '#architecture/s-5.5.5']
    .includes(response('UB bank 冲突').results[0]?.hash));
  assert.equal(response('UB GetCoreMemSize').results[0]?.hash, '#architecture/s-5.7.2');
  assert.ok(['#architecture/s-5.7.2', '#architecture/s-5.2.2']
    .includes(response('A5 UB GetCoreMemSize').results[0]?.hash));
});

test('S07 API and model evidence drives both snippet and landing anchor', () => {
  for (const query of ['UB GetCoreMemSize', 'A5 UB GetCoreMemSize']) {
    const first = response(query).results[0];
    assert.ok(['#architecture/s-5.7.2', '#architecture/s-5.2.2'].includes(first.hash), query);
    assert.match(first.snippet, /GetCoreMemSize/, query);
    assert.match(first.anchorText, /GetCoreMemSize/, query);
  }
  const a3 = response('A3 UB').results[0];
  assert.equal(a3.hash, '#architecture/s-5.3.3');
  assert.match(a3.snippet, /A2\/A3|A3/);
  assert.match(a3.snippet, /192\s*Ki?B/i);
  assert.doesNotMatch(a3.snippet, /Shared Memory/);
});

test('R09 validation accepts legal growth while duplicate hashes and conflicts still fail', () => {
  const pages = [{
    title: 'Chapter',
    sections: [
      { id: 's-1', level: 2, parentId: null },
      { id: 's-1.1', level: 3, parentId: 's-1' },
    ],
  }];
  assert.doesNotThrow(() => validatePageStructure(pages));
  assert.doesNotThrow(() => validatePageStructure([{
    title: 'Chapter',
    sections: [
      { id: 's-1', level: 2, parentId: null },
      { id: 's-1.1', level: 3, parentId: 's-1' },
      { id: 's-1.2', level: 3, parentId: 's-1' },
    ],
  }]));
  assert.throws(() => validatePageStructure([{
    title: 'Chapter',
    sections: [
      { id: 's-1', level: 2, parentId: null },
      { id: 's-1', level: 3, parentId: null },
    ],
  }]), /重复小节/);
  assert.doesNotThrow(() => validatePageStructure([...pages, {
    title: 'Another',
    sections: [{ id: 's-1', level: 2, parentId: null }],
  }]));

  const guide = { id: 'g', title: 'G' };
  const book = [{
    title: 'G',
    sections: [{
      id: 's-1',
      title: '1',
      level: 3,
      parentId: null,
      isPage: true,
      searchText: 'content',
      contentStatus: 'content',
    }],
  }];
  const aliases = Array.from({ length: 31 }, (_, index) => ({
    id: 'concept-' + index,
    terms: ['term-' + index],
  }));
  assert.doesNotThrow(() => validateSearchTerms(minimalTerms({
    aliases,
    recommendations: [{
      id: 'valid-target',
      exact: ['concept:concept-0'],
      targets: ['#g/s-1'],
    }],
  }), book, [guide]));
  assert.throws(() => validateSearchTerms(minimalTerms({
    aliases: [{ id: 'ub', terms: ['UB'] }, { id: 'other', terms: ['UB'] }],
  }), book, [guide]), /重复或跨概念冲突/);
});

test('R10 intent-aware snippets and table headers preserve source associations', () => {
  const ub = response('UB').results[0];
  assert.match(ub.snippet, /Unified Buffer/);
  assert.match(ub.snippet, /片上工作区/);
  const a2 = response('A2 UB 大小').results.find((item) => item.hash === '#architecture/s-5.3.3');
  assert.match(a2.snippet, /192\s*Ki?B/i);
  assert.doesNotMatch(a2.snippet, /GPU|Shared Memory/);
  const a5 = response('A5的UB有多大').results[0];
  assert.match(a5.snippet, /256\s*Ki?B/i);
  const table = response('A5的UB有多大').results.find((item) => item.hash === '#tiling/s-7.2.1');
  assert.match(table.snippet, /A5/);
  assert.match(table.snippet, /256\s*Ki?B/i);
  assert.match(table.snippet, /可用\s*248\s*Ki?B/i);
  const headers = ['规格项', 'A2', 'A5'];
  const a5First = formatTableRow(headers, ['UB', '192 KB', '256 KB']);
  assert.match(a5First, /A5：256 KB/);
  const a5Second = formatTableRow([headers[0], headers[2], headers[1]], ['UB', '256 KB', '192 KB']);
  assert.match(a5Second, /A5：256 KB/);
  const prose = content.book.flatMap((entry) => entry.sections)
    .flatMap((section) => (section.searchSegments ?? [])
      .filter((segment) => ['paragraph', 'list', 'table'].includes(segment.kind))
      .map((segment) => section.searchText.slice(segment.start, segment.end)));
  assert.ok(prose.length > 0);
  assert.ok(prose.every((text) => !/\*\*[^*]+\*\*/.test(text)),
    'plain search prose should not retain paired bold markers');
});

test('R11 target validation uses contentStatus and same-chapter descendants', () => {
  const guides = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }];
  const book = [
    {
      title: 'A',
      sections: [{
        id: 's-8.1',
        title: '8.1 Directory',
        level: 3,
        parentId: null,
        isPage: true,
        searchText: '',
        contentStatus: 'directory',
      }],
    },
    {
      title: 'B',
      sections: [{
        id: 's-8.1.1',
        title: '8.1.1 Content',
        level: 4,
        parentId: 's-8.1',
        isPage: false,
        searchText: 'content',
        contentStatus: 'content',
      }],
    },
  ];
  assert.throws(() => validateSearchTerms(minimalTerms({
    recommendations: [{
      id: 'cross-chapter',
      all: ['concept:ub'],
      targets: ['#a/s-8.1'],
    }],
  }), book, guides), /无内容目录/);

  book[1].sections.push({
    id: 's-8.1.2',
    title: '8.1.2 Outline',
    level: 4,
    parentId: 's-8.1',
    isPage: false,
    searchText: '',
    contentStatus: 'outline',
  });
  assert.throws(() => validateSearchTerms(minimalTerms({
    recommendations: [{
      id: 'outline-target',
      all: ['concept:ub'],
      targets: ['#b/s-8.1.2'],
    }],
  }), book, guides), /无正文提纲/);
  assert.throws(() => validateSearchTerms(minimalTerms({
    recommendations: [{
      id: 'missing-target',
      all: ['concept:ub'],
      targets: ['#b/s-404'],
    }],
  }), book, guides), /missing-target.*#b\/s-404/);

  book[0].sections.push({
    id: 's-8.1.1',
    title: '8.1.1 Child',
    level: 4,
    parentId: 's-8.1',
    isPage: false,
    searchText: 'content',
    contentStatus: 'content',
  });
  assert.doesNotThrow(() => validateSearchTerms(minimalTerms({
    recommendations: [{
      id: 'same-chapter-descendant',
      all: ['concept:ub'],
      targets: ['#a/s-8.1'],
    }],
  }), book, guides));
});

test('S08 directory descendants follow per-chapter parent chains', () => {
  const guides = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }];
  const book = [
    {
      title: 'A',
      sections: [
        {
          id: 's-1', title: '1', level: 3, parentId: null, isPage: true,
          searchText: '', contentStatus: 'directory',
        },
        {
          id: 's-1.1', title: '1.1', level: 4, parentId: 's-1', isPage: false,
          searchText: '', contentStatus: 'outline',
        },
        {
          id: 's-1.2', title: '1.2', level: 3, parentId: null, isPage: true,
          searchText: 'independent', contentStatus: 'content',
        },
      ],
    },
    {
      title: 'B',
      sections: [{
        id: 's-1.1.1', title: '1.1.1', level: 4, parentId: 's-1.1', isPage: false,
        searchText: 'cross chapter', contentStatus: 'content',
      }],
    },
  ];
  assert.throws(() => validateSearchTerms(minimalTerms({
    recommendations: [{
      id: 'frontier-directory',
      all: ['concept:ub'],
      targets: ['#a/s-1'],
    }],
  }), book, guides), /frontier-directory.*#a\/s-1/);

  book[0].sections.push({
    id: 's-1.1.1', title: '1.1.1', level: 4, parentId: 's-1.1', isPage: false,
    searchText: 'real child', contentStatus: 'content',
  });
  assert.doesNotThrow(() => validateSearchTerms(minimalTerms({
    recommendations: [{
      id: 'real-directory',
      all: ['concept:ub'],
      targets: ['#a/s-1'],
    }],
  }), book, guides));

  const crossChapterStatus = [
    {
      title: 'A',
      sections: [{
        id: 's-8.1', title: '8.1', level: 3, parentId: null, isPage: true,
        searchText: '',
      }],
    },
    {
      title: 'B',
      sections: [{
        id: 's-8.1.1', title: '8.1.1', level: 4, parentId: 's-8.1', isPage: false,
        searchText: 'content',
      }],
    },
  ];
  applyContentStatus(crossChapterStatus);
  assert.equal(crossChapterStatus[0].sections[0].contentStatus, 'outline');
  assert.equal(crossChapterStatus[1].sections[0].contentStatus, 'content');
});

test('S09 integrity compares the final corpus with an independent source outline', () => {
  const expected = deriveSourceCorpus(sourceText);
  assert.equal(deriveGuideRoutes(guidesText).length, expected.length);
  assert.equal(expected.length, content.book.length);
  assert.equal(expected.reduce((sum, chapter) => sum + chapter.sections.length, 0),
    content.book.reduce((sum, chapter) => sum + chapter.sections.length, 0));
  assert.doesNotThrow(() => validateCorpusIntegrity(sourceText, content.book, content.guides, guidesText));

  const missingSection = structuredClone(content.book);
  const tritonIndex = content.guides.findIndex((guide) => guide.id === 'triton');
  const sectionIndex = missingSection[tritonIndex].sections.findIndex((section) => section.id === 's-3.8.1');
  assert.notEqual(sectionIndex, -1);
  missingSection[tritonIndex].sections.splice(sectionIndex, 1);
  assert.throws(() => validateCorpusIntegrity(sourceText, missingSection, content.guides, guidesText),
    /#triton\/s-3\.8\.1/);

  const replacedSection = structuredClone(content.book);
  replacedSection[tritonIndex].sections.find((section) => section.id === 's-3.8.1').id = 's-3.8.99';
  assert.throws(() => validateCorpusIntegrity(sourceText, replacedSection, content.guides, guidesText),
    /缺少小节：#triton\/s-3\.8\.1/);

  const wrongParent = structuredClone(content.book);
  wrongParent[tritonIndex].sections.find((section) => section.id === 's-3.8.1').parentId = 's-3.7';
  assert.throws(() => validateCorpusIntegrity(sourceText, wrongParent, content.guides, guidesText),
    /#triton\/s-3\.8\.1.*父节点/);

  const duplicateRoutes = structuredClone(content.guides);
  duplicateRoutes[1].id = duplicateRoutes[0].id;
  assert.throws(() => validateCorpusIntegrity(sourceText, content.book, duplicateRoutes, guidesText),
    /章节路由缺失或重复/);

  const fencedFixture = [
    '# 第二卷 算子基础知识',
    '## Chapter',
    '### 1 Real',
    '```text',
    '### 9 Fenced example',
    '```',
    '#### 1.1 Child',
    '# 第三卷',
  ].join('\n');
  const fencedExpected = deriveSourceCorpus(fencedFixture);
  assert.deepEqual(fencedExpected, [{
    title: 'Chapter',
    sections: [
      { id: 's-1', level: 3, parentId: null },
      { id: 's-1.1', level: 4, parentId: 's-1' },
    ],
  }]);
  assert.doesNotThrow(() => validateCorpusIntegrity(fencedFixture, [{
    title: 'Chapter',
    sections: [
      { id: 's-1', level: 3, parentId: null },
      { id: 's-1.1', level: 4, parentId: 's-1' },
    ],
  }], [{ id: 'fixture', title: 'Chapter' }],
  '# 章节导读\n\n## Chapter\n\n- 路由：fixture\n- 原稿章节：Chapter'));

  const wrongRoute = structuredClone(content.guides);
  wrongRoute.find((guide) => guide.id === 'cannbot').id = 'cannwrong';
  assert.throws(() => validateCorpusIntegrity(sourceText, content.book, wrongRoute, guidesText),
    /路由应为 cannbot，实际为 cannwrong/);

  const swappedGuides = structuredClone(content.guides);
  [swappedGuides[0], swappedGuides[1]] = [swappedGuides[1], swappedGuides[0]];
  assert.throws(() => validateCorpusIntegrity(sourceText, content.book, swappedGuides, guidesText),
    /guides\.md 缺少原稿章节|路由应为/);

  const duplicateSection = structuredClone(content.book);
  const lastChapter = duplicateSection.at(-1);
  lastChapter.sections.push(structuredClone(lastChapter.sections.at(-1)));
  assert.throws(() => validateCorpusIntegrity(sourceText, duplicateSection, content.guides, guidesText),
    /存在重复小节/);

  const extraGuide = structuredClone(content.guides);
  extraGuide.push(structuredClone(extraGuide.at(-1)));
  assert.throws(() => validateCorpusIntegrity(sourceText, content.book, extraGuide, guidesText),
    /guide 数量从 guides\.md 推导/);
});

test('S10 exposes complete and partial result counts with missing core evidence', () => {
  const typo = response('UB AscendC::DataCopyPadd');
  assert.equal(typo.counts.complete, 0);
  assert.equal(typo.counts.partial, typo.total);
  assert.ok(typo.results.every((result) => result.group === 'partial'));
  assert.ok(typo.results.every((result) => result.missingRequired.includes('AscendC::DataCopyPadd')));

  const correct = response('UB AscendC::DataCopyPad');
  assert.ok(correct.counts.complete >= 1);
  assert.equal(correct.results[0].hash, '#ascendc/s-4.5.2');
  assert.ok(correct.counts.partial > 0);

  const allComplete = response('msOpProf');
  assert.ok(allComplete.counts.complete > 0);
  assert.equal(allComplete.counts.partial, 0);
  assert.equal(response('__NO_MATCH_987654__').total, 0);
});

test('T02 keeps complete matches as a prefix before partial results in every expansion', () => {
  for (const query of ['msOpProf 仿真', 'msOpGen 编译', 'msOpProf 采集', '性能', '工程']) {
    const result = response(query);
    const firstPartial = result.results.findIndex((item) => item.group === 'partial');
    if (firstPartial !== -1) {
      assert.ok(result.results.slice(firstPartial).every((item) => item.group === 'partial'),
        query + ' must not return complete results after partial results');
    }
    assert.equal(new Set(result.results.map((item) => item.hash)).size, result.total);
  }

  const groupedFixture = (completeCount) => ({
    guides: [{ id: 'grouped', title: 'Grouped', summary: '', intro: '', exercise: ['', ''] }],
    book: [{
      title: 'Grouped',
      searchText: '',
      searchSegments: [],
      sections: Array.from({ length: 8 }, (_, index) => {
        const text = index < completeCount ? 'needle missing' : 'needle';
        return {
          id: 's-' + (index + 1),
          title: (index + 1) + ' Needle',
          level: 3,
          parentId: null,
          isPage: true,
          searchText: text,
          searchSegments: [{ kind: 'paragraph', start: 0, end: text.length }],
          contentStatus: 'content',
        };
      }),
    }],
    searchTerms: minimalTerms({ aliases: [{ id: 'needle', terms: ['needle'] }] }),
  });
  for (const completeCount of [3, 6, 8]) {
    const groupedResult = search(createSearchIndex(groupedFixture(completeCount)),
      'needle missing', { initialLimit: 6, perPage: 2 });
    assert.deepEqual(groupedResult.counts, { complete: completeCount, partial: 8 - completeCount });
    const firstPartial = groupedResult.results.findIndex((item) => item.group === 'partial');
    if (firstPartial !== -1) {
      assert.ok(groupedResult.results.slice(firstPartial).every((item) => item.group === 'partial'));
    }
    assert.equal(new Set(groupedResult.results.map((item) => item.hash)).size, 8);
  }
});

test('T03 model and capacity answers must share one source segment', () => {
  for (const query of ['910B2 UB 容量', '910B2 UB 多少']) {
    const first = response(query).results[0];
    assert.ok(['#transformer/s-2.5.2', '#tiling/s-7.2.1'].includes(first.hash), query);
    assert.match(first.snippet, /910B2/i, query);
    assert.match(first.snippet, /UB/i, query);
    assert.match(first.snippet, /192\s*Ki?B/i, query);
    assert.match(first.snippet, /(?:(?:每\s*)?Vector\s*核|A2)/i, query);
    assert.match(first.anchorText, /910B2/i, query);
  }
  const a3 = response('A3 UB').results[0];
  assert.match(a3.snippet, /A2\/A3|A3/);
  assert.match(a3.snippet, /192\s*Ki?B/i);

  const fixture = {
    guides: [{ id: 'spec', title: 'Spec', summary: '', intro: '', exercise: ['', ''] }],
    book: [{
      title: 'Spec',
      searchText: '',
      searchSegments: [],
      sections: [
        {
          id: 's-1',
          title: '1 Direct',
          level: 3,
          parentId: null,
          isPage: true,
          searchText: '990X1 cache 128 KB',
          searchSegments: [{ kind: 'paragraph', start: 0, end: 20 }],
          contentStatus: 'content',
        },
        {
          id: 's-2',
          title: '2 Distractor',
          level: 3,
          parentId: null,
          isPage: true,
          searchText: '990X1 core count cache 256 KB',
          searchSegments: [
            { kind: 'paragraph', start: 0, end: 16 },
            { kind: 'paragraph', start: 17, end: 36 },
          ],
          contentStatus: 'content',
        },
      ],
    }],
    searchTerms: minimalTerms({
      aliases: [{ id: 'cache', terms: ['cache'] }],
      intents: [{ id: 'size', terms: ['容量', '多少'] }],
    }),
  };
  const fixtureResult = search(createSearchIndex(fixture), '990X1 cache 容量', { initialLimit: 6, perPage: 2 });
  assert.equal(fixtureResult.results[0].hash, '#spec/s-1');
  assert.match(fixtureResult.results[0].snippet, /990X1 cache 128 KB/);
});

test('T05 low-frequency and short code identifiers remain complete while typing', () => {
  const sequences = [
    ['GetTil', 'GetTili', 'GetTiling', 'GetTilingDat', 'GetTilingData'],
    ['gettili', 'gettiling', 'gettilingdata'],
    ['AddCustomTiling', 'AddCustomTilingData'],
    ['TQu', 'TQue', 'tqu', 'tque'],
  ];
  for (const sequence of sequences) {
    for (const query of sequence) assert.ok(response(query).total > 0, query + ' should have one-shot API candidates');
  }
  const tilingData = response('GetTilingData').results[0];
  assert.ok(['#tiling/s-7.3.2', '#tools/s-9.1.3.3'].includes(tilingData?.hash));
  assert.match(tilingData?.snippet ?? '', /GetTilingData/);
  assert.ok(response('AddCustomTilingData').results.some((result) => result.hash === '#ascendc/s-4.10.2'));
  assert.equal(response('MAXUBSIZE').total, 0);

  for (const completed of ['GetTilingData', 'AddCustomTilingData', 'TQue']) {
    for (let length = completed.length; length >= 3; length--) {
      const query = completed.slice(0, length);
      assert.ok(response(query).total > 0, query + ' must survive Backspace');
      assert.equal(response(query).correction, undefined, query);
    }
  }
});

test('T06 normalized code API is evidence for snippets at every letter case', () => {
  for (const query of ['UB GetCoreMemSize', 'UB GETCOREMEMSIZE', 'UB getcorememsize']) {
    const first = response(query).results[0];
    assert.equal(first.hash, '#architecture/s-5.7.2', query);
    assert.match(first.snippet, /GetCoreMemSize/i, query);
    assert.match(first.anchorText, /GetCoreMemSize/i, query);
  }
  const dataCopy = response('UB datacopypad').results[0];
  assert.equal(dataCopy.hash, '#ascendc/s-4.5.2');
  assert.match(dataCopy.snippet, /DataCopyPad/i);
});

test('W01 capacity answers require local evidence for each memory family, with or without a model', () => {
  for (const q of ['A5 的 SSBuffer 有多大', 'A5 SSBuffer 容量', 'SSBuffer 容量',
    'a5 ssbuf 大小', '950PR SSBuffer 多大', '950DT SSBuffer 容量', 'A5 SSBuffer 非 MIX 容量',
    'Ascend 950PR SSBuffer 容量', 'A5 950DT SSBuffer 容量', '3510 SSBuffer 容量', 'A5 SS Buffer capacity']) {
    const r = response(q);
    assert.ok(r.counts.complete > 0, q);
    assert.match(r.results[0].snippet, /SSBuffer.*\b3\s*KB/i, q);
    assert.ok(r.results.filter(hit => hit.group !== 'partial').every(hit => hit.evidence?.size), q);
    assert.ok(!r.results.some(hit => hit.hash === '#tiling/s-7.2' && hit.group !== 'partial'), q);
  }
  for (const q of ['A5 BT 容量', 'BT 容量', 'A2 BT Buffer 容量', 'A5 FP 容量', 'A3 SSBuffer 容量',
    'A5 SSBuffer 256 KB', 'A5 UB 192 KB 容量', 'A5 BT 容量怎么查', '查询 BT 容量']) {
    assert.equal(response(q).counts.complete, 0, q);
  }
  for (const q of ['A5 HBM 容量', '950DT HBM 多大', 'A5 显存大小']) {
    const r = response(q);
    assert.ok(r.counts.complete > 0 && r.results[0].evidence?.size, q);
    assert.match(r.results[0].snippet, /(?:128|144)\s*GB/, q);
  }
  const both = response('A5 UB 和 SSBuffer 容量').results[0];
  assert.match(both.snippet, /UB.*256\s*KB.*SSBuffer.*\b3\s*KB/i);
  for (const q of ['A5 每核 SSBuffer 容量', 'A5 SSBuffer 非MIX 容量', 'A5 SSBuffer 每个 AIV 有多大',
    'A5 SSBuffer MIX 1:2 多大']) {
    assert.match(response(q).results[0].snippet, /3 KB.*MIX 1:2.*每核 1 KB/, q);
  }
  assert.match(response('A5 SSBuffer 对齐多少字节').results[0].snippet, /32 字节对齐/);
  assert.match(response('A5 BT 容量').results[0].snippet, /\bBT\b|BiasTable/);
  assert.match(response('A5 L2Cache 容量').results[0].snippet, /128 MB/);
  assert.match(response('A5 HBM 容量').results[0].snippet, /PR 128 GB.*DT 144 GB/);
  assert.match(response('A5 UB GetCoreMemSize 容量').results[0].snippet, /GetCoreMemSize/);
  assert.match(response('UB 大小 怎么查').results[0].snippet, /GetCoreMemSize.*UB/);
  assert.ok(response('A5 SSBuffer 容量查询').results.every(hit => hit.group === 'partial' || hit.evidence?.size));
  assert.ok(response('A5 SSBuffer 3 KB').counts.complete);
});

test('W01 model, alias, width and lookup variations use the same capacity evidence', () => {
  for (const model of ['A5', '950PR', '950DT', '3510', 'Ascend 950PR', 'A5 950DT']) {
    for (const term of ['SSBuffer', 'ssbuffer', 'SSBUF', 'SS Buffer', 'ＳＳＢｕｆｆｅｒ']) {
      for (const q of [model + ' ' + term + ' 容量', model + ' 的 ' + term + ' 有多大',
        term + ' 在 ' + model + ' 上有多少 KB', model + ' ' + term + ' 容量怎么查',
        model + ' ' + term + ' capacity']) {
        const r = response(q);
        assert.ok(r.counts.complete > 0, q);
        assert.match(r.results[0].snippet, /SSBuffer.*\b3 KB/i, q);
        assert.ok(r.results.every(hit => hit.group === 'partial' || hit.evidence?.size), q);
      }
    }
  }
});

test('W01 adding a memory alias needs no code change and cannot promote incidental figures', () => {
  const fixture = fixtureContent();
  fixture.searchTerms = structuredClone(content.searchTerms);
  fixture.searchTerms.aliases.push({ id: 'scratch', terms: ['ScratchRAM'], memory: true });
  validateSearchTerms(fixture.searchTerms, content.book, content.guides);
  const malformed = structuredClone(fixture.searchTerms);
  malformed.aliases.at(-1).memory = 'false';
  assert.throws(() => validateSearchTerms(malformed, content.book, content.guides), /memory/);
  const rows = ['A5 ScratchRAM 容量未公布', 'A5 ScratchRAM 容量未披露', 'A5 ScratchRAM 容量为 12 KB',
    'A5 ScratchRAM 带宽为 64 GB/s', 'A5 ScratchRAM 对齐要求 4 KB', 'A5 ScratchRAM 通过 UB 传递 256 KB',
    'A5 ScratchRAM。A3 的容量是 128 KB', 'A5 ScratchRAM 访问延迟未公开',
    'A5 ScratchRAM 之外的 UB 容量为 256 KB', 'A5 ScratchRAM 存储大小见 GetBufferSize(UB)'];
  fixture.book[0].sections = rows.map((searchText, i) => ({ ...fixture.book[0].sections[i],
    searchText, searchSegments: [{ kind: searchText.includes('GetBufferSize') ? 'code' : 'paragraph',
      start: 0, end: searchText.length }] }));
  const corpus = createSearchIndex(fixture);
  for (const q of ['A5 ScratchRAM 容量', 'A5 ScratchRAM 容量怎么查']) {
    const r = search(corpus, q);
    assert.deepEqual(new Set(r.results.filter(hit => hit.group !== 'partial').map(hit => hit.snippet)),
      new Set(rows.slice(0, 3)));
  }
});

test('W02 an API with a concept favors an explanation that demonstrates both', () => {
  for (const q of ['tl.load mask', '掩码 tl.load', 'tl.store mask', 'TL.STORE 掩码']) {
    const hit = response(q).results[0];
    assert.match(hit.title, /掩码/, q);
    assert.match(hit.snippet, /tl\.(?:load|store).*mask/i, q);
  }
  const fixture = fixtureContent();
  fixture.searchTerms = content.searchTerms;
  fixture.book[0].sections = ['执行示例', '掩码与边界'].map((title, i) => {
    const searchText = 'xx.read(data, mask=m)\n'.repeat(i ? 1 : 10);
    return { ...fixture.book[0].sections[i], title, searchText,
      searchSegments: [{ kind: 'code', start: 0, end: searchText.length }] };
  });
  assert.equal(search(createSearchIndex(fixture), 'xx.read mask').results[0].title, '掩码与边界');
});

test('W02 spelling corrections and original terms favor the topic heading over repeated mentions', () => {
  for (const q of ['softmx', 'softmax', 'softmaax']) {
    assert.match(response(q).results[0].title,
      /^\d+(?:\.\d+)*\s+(?:[⭐💡]\s*(?:重点|理解)\s*)?softmax\b/i, q);
  }
  const fixture = fixtureContent();
  fixture.searchTerms.aliases.push({ id: 'gradient', terms: ['gradient'] });
  fixture.book[0].sections = ['1.1 From gradient to gradient', '1.2 Gradient 的定义'].map((title, i) =>
    ({ ...fixture.book[0].sections[i], title, searchText: 'gradient', searchSegments: [] }));
  const corpus = createSearchIndex(fixture);
  for (const q of ['gradient', 'gradint']) assert.match(search(corpus, q).results[0].title, /定义/);
});

test('W02 top hits are independent of configured recommendation targets', () => {
  const withoutBoosts = createSearchIndex({ ...content,
    searchTerms: { ...content.searchTerms, rules: [], recommendations: [] } });
  for (const q of ['tl.load mask', 'softmx']) {
    assert.equal(search(withoutBoosts, q).results[0].hash, response(q).results[0].hash, q);
  }
});

test('W03 text, comparison tables and source links agree on SSBuffer capacity and transfer roles', () => {
  const lines = sourceText.split(/\r?\n/).filter(line => /SSBuffer/i.test(line));
  assert.ok(lines.some(line => /SSBuffer 总容量为 3 KB/.test(line)));
  assert.ok(lines.some(line => /非 MIX.*各自独占 1 KB/.test(line)));
  assert.ok(lines.some(line => /MIX 1:2.*共享.*3 KB/.test(line)));
  assert.ok(lines.some(line => /\| SSBuffer \|.*\b3 KB.*非 MIX.*1 KB/.test(line)));
  assert.ok(lines.some(line => /\| A5 SSBuffer 总容量 3 KB.*非 MIX.*1 KB/.test(line)));
  for (const line of lines) {
    // Other buffers may lawfully appear with different sizes in the same paragraph.
    assert.doesNotMatch(line, /SSBuffer[^。；\n]*(?:官方未公布容量|直通道传递中间块)/i);
    for (const [, amount] of line.matchAll(/SSBuffer\s*(?:（A5，\s*)?(?:总?容量[为是]?\s*)?\**(\d+)\s*KB/ig)) {
      assert.equal(amount, '3', line);
    }
  }
  assert.match(sourceText, /hiascend\.com\/.*\/GetSsbufBaseAddr\.md/);
  assert.match(sourceText, /asc\.gitcode\.com\/.*\/ssbuffer_inter_core_memory_feature\.html/);
  assert.match(sourceText, /Fixpipe 搬运 L0C 到 UB/);
});

test('V01 device availability survives word order, modifiers and negated faults', () => {
  const remote = '#tools/s-9.2.2.2';
  const local = '#tools/s-9.2.2.3';
  for (const state of ['没有可用的NPU', '没有可用 NPU', 'NPU坏了', '没装NPU', '不依赖NPU',
    '没办法上板', '无法在NPU上', '没有可用的板卡', 'NPU设备不可用', '没有 NPU 设备',
    '没法使用真实的 NPU', '不能在真实的昇腾卡上', '未安装 NPU', 'NPU 出故障了',
    '没有办法上板', 'NPU 现在不能正常工作', '暂时无法连接板卡',
    'NPU环境不可用', '没有连接到NPU', '上不了板', '没法在本地上板',
    '没有空闲可用的 NPU', 'NPU不在身边', '不依赖真实硬件', '没有机器']) {
    for (const action of ['采集性能', '做性能分析']) {
      const q = '请问' + state + '怎么' + action;
      const r = response(q);
      assert.ok(r.analysis.intents.includes('offline'), q);
      assert.equal(r.results[0]?.hash, local, q);
      assert.ok(!r.results.some(x => x.hash === remote && x.group !== 'partial'), q);
    }
  }
  for (const state of ['NPU 没有故障', '没有板卡错误', '有可用的 NPU', 'NPU 正常', '没有设备问题']) {
    const r = response(state + '，怎么上板采集性能');
    assert.equal(r.results[0]?.hash, remote, state);
    assert.ok(!r.analysis.intents.includes('offline'));
  }
  for (const q of ['不对齐', '没有卡顿', '无设备错误', '没有 NPU 报错', '不支持的算子',
    '有没有NPU', '有无可用的 NPU', '无硬件故障', '没有机器学习基础']) {
    assert.ok(!response(q).analysis.intents.includes('offline'), q);
  }
});

test('V02 single-model capacity needs evidence binding the requested level and model', () => {
  for (const [q, value] of [
    ['A5 每核 UB 容量', /256\s*Ki?B/i], ['A5 每核 L1 容量', /512\s*Ki?B/i],
    ['A5芯片的L1容量', /512\s*Ki?B/i], ['A3 L2 每个 Die 容量', /未公开/],
    ['A3芯片的L2缓存容量', /未公开/], ['A5 L0C 缓冲区容量', /256\s*Ki?B/i],
    ['A5每个核的L1容量', /512\s*Ki?B/i], ['910B2 UB 容量 每核', /192\s*Ki?B/i],
    ['A5 L0B缓存有多大', /64\s*Ki?B/i], ['A3 L2 每个Die有多少MB', /未公开/],
    ['A5 UB 可用容量', /可用\s*248\s*Ki?B/i], ['A5 UB usable capacity', /248\s*Ki?B/i],
  ]) {
    const r = response(q);
    assert.ok(r.counts.complete > 0, q);
    assert.match(r.results[0].snippet, value, q);
    assert.ok(r.results.filter(x => x.group !== 'partial').every(x => x.evidence?.size), q);
  }
  assert.ok(['#architecture/s-5.7.2', '#architecture/s-5.2.2']
    .includes(response('A5 UB GetCoreMemSize').results[0].hash));
  assert.equal(response('A5 UB AscendC::NonexistentAPI 容量').counts.complete, 0);
  const scattered = fixtureContent('这里介绍 A5。A2 的 UB 总容量为 192 KB。');
  scattered.searchTerms = content.searchTerms;
  assert.equal(search(createSearchIndex(scattered), 'A5 每核 UB 容量').counts.complete, 0);
});

test('V02 real specifications stay consistent across models, levels and phrasing', () => {
  const levels = ['UB', 'L1', 'L2', 'L0A', 'L0B', 'L0C'];
  for (const [models, values] of [
    [['A2', '910B2'], ['192KB', '512KB', '192MB', '64KB', '64KB', '128KB']],
    [['A3', '910C'], ['192KB', '512KB', '未公开', '64KB', '64KB', '128KB']],
    [['A5'], ['256KB', '512KB', '128MB', '64KB', '64KB', '256KB']],
  ]) {
    for (const model of models) {
      for (const [i, level] of levels.entries()) {
        for (const q of [model + ' ' + level + ' 容量', model + '芯片的' + level + '容量',
          model + ' 每核 ' + level + ' 容量', level + ' 在' + model + '上有多大',
          model + ' 的 ' + level + ' 每个 Die 容量', model + ' ' + level + ' buffer 容量',
          model + ' ' + level + ' 缓冲区容量', model + ' ' + level + ' 大小是多少']) {
          const result = response(q);
          assert.ok(result.counts.complete > 0, q);
          const snippet = result.results[0].snippet.replace(/\s/g, '')
            .replace(/KiB/gi, 'KB').replace(/MiB/gi, 'MB').replace(/GiB/gi, 'GB');
          assert.ok(snippet.includes(values[i]), q + ' ' + snippet);
          if (values[i] === '未公开') assert.doesNotMatch(snippet, /\d+[KM]B/i);
        }
      }
    }
  }
});

test('V02 comparison answers bind each requested pair within a single table', () => {
  for (const [q, expected] of [
    ['A3和A5 L2容量', /A3.*未公开.*A5.*128 MB/],
    ['A5 L1 和 L2容量', /L1.*512 KB.*L2.*128 MB/],
    ['A5 L2 L1容量', /L2.*128 MB.*L1.*512 KB/],
    ['A3 A5 UB 容量', /A3.*192 KB.*A5.*256 KB/],
  ]) {
    const r = response(q);
    assert.ok(r.counts.complete > 0, q);
    assert.match(r.results[0].snippet, expected, q);
    assert.ok(r.results[0].tableMatch);
  }
  assert.ok(response('A5 UB 256').counts.complete > 0);
});

test('V03 multiword terms own their spans once regardless of case, whitespace or repetition', () => {
  for (const term of ['L2 Cache', 'L1 Buffer', 'Unified Buffer', 'Vector Core', 'Double Buffer']) {
    const expected = response('A5 ' + term + ' 容量');
    for (const word of [term.toLowerCase(), term.toUpperCase(), term.toUpperCase().replace(' ', '   ')]) {
      const r = response('A5 ' + word + ' 容量');
      assert.deepEqual(r.analysis.tokens.map(t => t.id), expected.analysis.tokens.map(t => t.id), word);
      assert.deepEqual(firstHashes(r), firstHashes(expected), word);
      assert.deepEqual(r.counts, expected.counts, word);
    }
  }
  assert.equal(response('A5 L2 CACHE 容量').results[0].snippet, response('A5 L2 Cache 容量').results[0].snippet);
  assert.equal(response('A5 UNIFIED BUFFER 容量').analysis.requiredTokens.length, 2);
  assert.equal(response('L2 CACHE CACHE').analysis.requiredTokens.length, 2);
  assert.equal(response('192 KB').analysis.requiredTokens.length, 1);
  assert.equal(response('192 KB 192 KB').analysis.requiredTokens.length, 1);
  assert.equal(response('🔍  AscendC::DataCopy').analysis.protectedTokens[0].raw, 'AscendC::DataCopy');
});

test('V05 complete qualified and snake_case identifiers stay discoverable while typing', () => {
  for (const name of ['get_device_properties', 'make_tensor_descriptor', 'get_active_torch_device',
    'program_id', 'block_size', 'tl.program_id', 'tl.make_tensor_descriptor', 'AscendC::DataCopyPad']) {
    const full = response(name).results[0];
    assert.ok(full, name);
    for (let i = name.length - 1; i >= Math.max(3, name.lastIndexOf('_') + 1, name.length - 4); i--) {
      const q = name.slice(0, i);
      const r = response(q);
      if (q === 'AscendC::DataCopy') {
        // This shorter name is itself a complete, distinct API.
        assert.ok(r.total > 0);
        assert.ok(r.analysis.tokens.every(t => !t.prefix));
        assert.match(r.results[0].snippet, /AscendC::DataCopy\(/);
        continue;
      }
      assert.ok(r.results.some(item => item.hash === full.hash), q);
      assert.equal(r.correction, undefined, q);
      assert.ok(highlightText(name, r.results[0].highlightTerms, r.results[0].highlightPrefixes)
        .some(piece => piece.marked), q);
    }
  }
  for (const name of ['__NPU_ARCH__', 'BLOCK_SIZE', 'DataCopyPad', 'A5', 'UB']) {
    assert.equal(response(name).analysis.tokens.some(t => t.prefix), false, name);
  }
  assert.equal(response('AscendC::DataCopyPadd').total, 0);
});

test('V06 acronym-led names use the same identity and evidence for all spellings', () => {
  for (const api of ['TPipe', 'TBuf', 'SSBuffer', 'L2Cache', 'RMSNorm', 'NVLink', 'NVSwitch', 'TPosition']) {
    const original = response('UB ' + api);
    for (const form of [api, api.toLowerCase(), api.toUpperCase()]) {
      const result = response('UB ' + form);
      assert.deepEqual(firstHashes(result), firstHashes(original), form);
      assert.equal(result.results[0]?.snippet, original.results[0]?.snippet, form);
      assert.equal(result.results[0]?.anchorText, original.results[0]?.anchorText, form);
      const aliasTerms = content.searchTerms.aliases
        .find((alias) => alias.terms.some((term) => term.toLowerCase() === api.toLowerCase()))?.terms ?? [];
      const expectedTerms = new Set([api, ...aliasTerms].map(normalizeText));
      const evidence = result.results.find((hit) =>
        hit.matched.some((term) => expectedTerms.has(normalizeText(term))));
      assert.ok(evidence, form);
      const matchedTerm = evidence.matched.find((term) => expectedTerms.has(normalizeText(term)));
      assert.match(evidence.snippet, new RegExp(matchedTerm, 'i'), form);
      assert.match(evidence.anchorText, new RegExp(matchedTerm, 'i'), form);
    }
  }
  assert.equal(response('__npu_arch__').results[0].hash, response('__NPU_ARCH__').results[0].hash);
});

test('V07 corpus statistics follow actual compiled text and newly added sections', () => {
  const report = summarizeCorpus(index);
  assert.equal(report.records, index.records.length);
  assert.equal(report.searchTextCharacters, index.records.reduce((n, item) => n + item.text.length, 0));
  const fixture = fixtureContent('delta');
  const before = summarizeCorpus(createSearchIndex(fixture));
  fixture.book[0].sections.push({ ...fixture.book[0].sections[0], id: 's-999', title: '999 New' });
  const after = summarizeCorpus(createSearchIndex(fixture));
  assert.equal(after.chapters, before.chapters);
  assert.equal(after.sections, before.sections + 1);
  assert.equal(after.records, before.records + 1);
  assert.equal(after.searchTextCharacters, before.searchTextCharacters + 5);
});

test('T10 mixed partial-result sets cannot be summarized by the first result', () => {
  const fixture = fixtureContent();
  fixture.book[0].sections = ['alpha', 'beta', 'beta'].map((text, i) => ({
    ...fixture.book[0].sections[i], searchText: text,
    searchSegments: [{ kind: 'paragraph', start: 0, end: text.length }],
  }));
  const corpus = createSearchIndex(fixture);
  for (const query of ['alpha beta', 'beta alpha']) {
    const result = search(corpus, query);
    assert.equal(result.counts.complete, 0);
    assert.ok(result.counts.partial > 1);
    const matchedSignatures = new Set(result.results.map((item) => [...item.matched].sort().join('|')));
    assert.ok(matchedSignatures.size > 1, query + ' should expose heterogeneous partial hits');
  }
});

test('V04 a new lesson can turn partial results into complete ones without changing earlier evidence', () => {
  const queries = ['DataCopyPad msOpProf', 'TQue 910B2'];
  const expanded = structuredClone(content);
  const lesson = expanded.book.flatMap(b => b.sections).find(s => s.id === 's-4.5.2');
  const extra = '用 msOpProf 采集 DataCopyPad 的搬运性能，对比 910B2 上的 TQue 配置。';
  const start = lesson.searchText.length + 2;
  lesson.searchText += '\n\n' + extra;
  lesson.searchSegments.push({ kind: 'paragraph', start, end: lesson.searchText.length });
  const enlarged = createSearchIndex(expanded);
  for (const q of queries) {
    const expected = new Set(response(q).results.filter(hit => hit.group !== 'partial').map(hit => hit.hash));
    expected.add('#ascendc/s-4.5.2');
    const r = search(enlarged, q);
    assert.equal(r.counts.complete, expected.size);
    assert.deepEqual(new Set(r.results.filter(hit => hit.group !== 'partial').map(hit => hit.hash)), expected);
    assert.equal(r.total, r.counts.complete + r.counts.partial);
  }
});
