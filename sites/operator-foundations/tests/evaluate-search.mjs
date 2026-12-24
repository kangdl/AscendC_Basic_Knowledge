import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createSearchIndex, search } from '../src/search.js';
import { summarizeCorpus, summarizeRanks } from './search-metrics.mjs';

const siteDirectory = fileURLToPath(new URL('../', import.meta.url));
const projectDirectory = fileURLToPath(new URL('../../../', import.meta.url));
const content = JSON.parse(await readFile(join(siteDirectory, 'dist', 'content.json'), 'utf8'));
const queries = JSON.parse(await readFile(join(projectDirectory, 'docs', 'search', 'queries.json'), 'utf8'));
const baseline = JSON.parse(await readFile(join(projectDirectory, 'docs', 'search', 'baseline-old.json'), 'utf8'));
const index = createSearchIndex(content);

const results = queries.map((testCase) => {
  const response = search(index, testCase.query, { initialLimit: 6, perPage: 2 });
  const firstRelevantRank = response.results.findIndex((result) => testCase.anyOf.includes(result.hash)) + 1 || null;
  return {
    group: testCase.group,
    query: testCase.query,
    expected: testCase.anyOf,
    k: testCase.k,
    top3: response.results.slice(0, 3).map((result) => ({
      hash: result.hash,
      title: result.title,
      group: result.group,
      score: Number(result.score.toFixed(4)),
      snippet: result.snippet,
    })),
    firstRelevantRank,
    top3Passed: firstRelevantRank !== null && firstRelevantRank <= 3,
    kPassed: firstRelevantRank !== null && firstRelevantRank <= testCase.k,
    mrrAt3: firstRelevantRank !== null && firstRelevantRank <= 3 ? 1 / firstRelevantRank : 0,
    correction: response.correction?.replacement,
    expanded: response.analysis.expanded,
  };
});

const groupMetrics = Object.fromEntries([...new Set(results.map((result) => result.group))].map((group) => {
  const inGroup = results.filter((result) => result.group === group);
  return [group, summarizeRanks(inGroup)];
}));

for (const result of results.slice(0, 5)) search(index, result.query);
const timings = [];
for (let round = 0; round < 80; round++) {
  for (const testCase of queries) {
    const start = performance.now();
    search(index, testCase.query, { initialLimit: 6, perPage: 2 });
    timings.push(performance.now() - start);
  }
}
timings.sort((left, right) => left - right);
const percentile = (value) => timings[Math.min(timings.length - 1, Math.floor(timings.length * value))];
const metrics = {
  ...summarizeRanks(results),
  k1Passed: results.filter((result) => result.k === 1 && result.kPassed).length,
  k1Total: results.filter((result) => result.k === 1).length,
  groups: groupMetrics,
};
const report = {
  algorithm: 'search.js BM25 and intent rules',
  capturedAtCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: projectDirectory, encoding: 'utf8' }).trim(),
  corpus: summarizeCorpus(index),
  baselineCorpus: baseline.corpus,
  baselineMetrics: { ...baseline.metrics, ...summarizeRanks(baseline.results) },
  metrics,
  pureQueryMilliseconds: {
    samples: timings.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    max: timings.at(-1),
  },
  results,
};

await writeFile(join(projectDirectory, 'docs', 'search', 'results-new.json'), JSON.stringify(report, null, 2) + '\n');
const comparisonRows = results.map((result, index) => {
  const oldResult = baseline.results[index];
  const top3 = (items) => items.map((item, itemIndex) =>
    (itemIndex + 1) + '. `' + item.hash + '`').join('<br>') || '无';
  return '| ' + result.group + ' | `' + result.query.replaceAll('|', '\\|') + '` | ' +
    result.expected.map((hash) => '`' + hash + '`').join('<br>') + ' | ' +
    top3(oldResult.top3) + ' | ' + top3(result.top3) + ' | ' +
    (result.firstRelevantRank ?? '未命中') + ' | ' +
    (result.top3Passed ? '✓' : '✗') + ' / ' + (result.kPassed ? '✓' : '✗') + ' |';
});
const comparison = [
  '# ' + metrics.queries + ' 条搜索验收用例排名对照',
  '',
  '该文件由 `node tests/evaluate-search.mjs` 生成，排序顺序与界面最终去重展示顺序一致。',
  '',
  '当前索引含 ' + report.corpus.chapters + ' 章、' + report.corpus.sections + ' 节、' +
    report.corpus.records + ' 条记录。各记录 text 合计 ' + report.corpus.searchTextCharacters +
    ' 个字符（UTF-16 计数）。旧版基线的提取规则不同，语料统计另存于 baselineCorpus。',
  '',
  '- 首条命中从基线 ' + report.baselineMetrics.top1Passed + '/' + report.baselineMetrics.queries +
    ' 变为 ' + metrics.top1Passed + '/' + metrics.queries,
  '- 未命中首条的查询为 ' + (results.filter(r => r.firstRelevantRank !== 1)
    .map(r => r.query + '（' + (r.firstRelevantRank ?? '未命中') + '）').join('、') || '无'),
  '- 基线前三：' + baseline.metrics.top3Passed + '/' + baseline.metrics.queries,
  '- 新版前三：' + metrics.top3Passed + '/' + metrics.queries,
  '- 新版按 k：' + metrics.kPassed + '/' + metrics.queries,
  '- 新版 MRR@3：' + metrics.mrrAt3.toFixed(5),
  '',
  '| 分组 | 查询 | 可接受结果 | 旧版前三 | 新版前三 | 首个相关名次 | 通过（前三 / k） |',
  '| --- | --- | --- | --- | --- | ---: | --- |',
  ...comparisonRows,
  '',
].join('\n');
await writeFile(join(projectDirectory, 'docs', 'search', 'ranking-comparison.md'), comparison);
console.log('首条 ' + metrics.top1Passed + '/' + metrics.queries +
  '，前三 ' + metrics.top3Passed + '/' + metrics.queries +
  '，按 k ' + metrics.kPassed + '/' + metrics.queries +
  '，k=1 ' + metrics.k1Passed + '/' + metrics.k1Total +
  '，MRR@3 ' + metrics.mrrAt3.toFixed(3) +
  '，纯查询 P95 ' + report.pureQueryMilliseconds.p95.toFixed(2) + ' ms。');
for (const [group, values] of Object.entries(metrics.groups)) {
  console.log(group + '：前三 ' + values.top3Passed + '/' + values.queries +
    '，按 k ' + values.kPassed + '/' + values.queries +
    '，MRR@3 ' + values.mrrAt3.toFixed(3) + '。');
}
for (const failure of results.filter((result) => !result.top3Passed || !result.kPassed)) {
  console.log('未通过：' + failure.group + ' / ' + failure.query + ' / 名次 ' +
    (failure.firstRelevantRank ?? '未命中') + ' / 预期 ' + failure.expected.join(' 或 '));
}
