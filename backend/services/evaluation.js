const { PATTERNS } = require('./validation');

function calculateMetrics(actual, predicted) {
  let truePositive = 0;
  let falsePositive = 0;
  let falseNegative = 0;
  for (const id of predicted) {
    if (actual.has(id)) truePositive += 1;
    else falsePositive += 1;
  }
  for (const id of actual) {
    if (!predicted.has(id)) falseNegative += 1;
  }
  const precision = truePositive + falsePositive ? truePositive / (truePositive + falsePositive) : 0;
  const recall = truePositive + falseNegative ? truePositive / (truePositive + falseNegative) : 0;
  const f1 = precision + recall ? 2 * precision * recall / (precision + recall) : 0;
  return {
    truePositive,
    falsePositive,
    falseNegative,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1: Number(f1.toFixed(4))
  };
}

async function evaluate(models, threshold = 60) {
  const [truth, rings, risks, accountCount, ringCount, seeds] = await Promise.all([
    models.GroundTruth.find({ source: 'synthetic' }).lean(),
    models.Ring.find({}).lean(),
    models.AccountRisk.find({}).lean(),
    models.Account.countDocuments({}),
    models.GroundTruth.distinct('ringLabel', { source: 'synthetic' }).then((items) => items.length),
    models.GroundTruth.distinct('seed', { source: 'synthetic' })
  ]);
  const riskPredicted = new Set(risks
    .filter((risk) => risk.score >= threshold)
    .map((risk) => risk.accountId));
  const patterns = {};
  for (const pattern of PATTERNS.filter((item) => item !== 'cluster')) {
    const actual = new Set(truth.filter((row) => row.pattern === pattern).map((row) => row.accountId));
    const predicted = new Set(rings
      .filter((ring) => ring.pattern === pattern && ring.status !== 'false_positive' && ring.score >= threshold)
      .flatMap((ring) => ring.members));
    patterns[pattern] = calculateMetrics(actual, predicted);
  }
  const actualAll = new Set(truth.map((row) => row.accountId));
  const overall = calculateMetrics(actualAll, riskPredicted);
  const falsePositives = [...riskPredicted]
    .filter((accountId) => !actualAll.has(accountId))
    .map((accountId) => {
      const risk = risks.find((item) => item.accountId === accountId);
      return { accountId, score: risk.score, reasons: risk.reasons };
    });

  const ringLabels = new Map();
  for (const row of truth) {
    if (!ringLabels.has(row.ringLabel)) ringLabels.set(row.ringLabel, []);
    ringLabels.get(row.ringLabel).push(row.accountId);
  }
  let foundRings = 0;
  for (const members of ringLabels.values()) {
    if (rings.some((ring) => ring.status !== 'false_positive' && ring.score >= threshold
      && members.filter((member) => ring.members.includes(member)).length / members.length >= 0.6)) {
      foundRings += 1;
    }
  }
  return {
    synthetic: true,
    threshold,
    dataset: { seed: seeds.length === 1 ? seeds[0] : null, accounts: accountCount, plantedRings: ringCount },
    patterns,
    overall,
    ringLevelRecall: ringCount ? Number((foundRings / ringCount).toFixed(4)) : 0,
    falsePositives,
    thresholdSweep: thresholdSweep(risks, actualAll, [40, 60, 80])
  };
}

function thresholdSweep(risks, actual, thresholds) {
  return thresholds.map((threshold) => {
    const predicted = new Set(risks.filter((risk) => risk.score >= threshold).map((risk) => risk.accountId));
    return { threshold, ...calculateMetrics(actual, predicted) };
  });
}

module.exports = { calculateMetrics, evaluate, thresholdSweep };
