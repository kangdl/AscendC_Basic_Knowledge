export function summarizeCorpus(index) {
  const records = index.records.length;
  const chapters = index.records.filter(item => item.kind === 'chapter').length;
  return {
    chapters,
    sections: records - chapters,
    records,
    searchTextCharacters: index.records.reduce((sum, item) => sum + item.text.length, 0),
  };
}

// Compute all rank metrics from the same displayed order. Null means no match.
export function summarizeRanks(results) {
  const ranks = results.map(result => result.firstRelevantRank);
  return {
    queries: ranks.length,
    top1Passed: ranks.filter(rank => rank === 1).length,
    top3Passed: ranks.filter(rank => rank >= 1 && rank <= 3).length,
    kPassed: results.filter(({ firstRelevantRank: rank, k }) => rank >= 1 && rank <= k).length,
    mrrAt3: ranks.reduce((sum, rank) => sum + (rank >= 1 && rank <= 3 ? 1 / rank : 0), 0) /
      Math.max(1, ranks.length),
  };
}
