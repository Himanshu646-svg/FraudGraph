const express = require('express');
const config = require('../config/detection.config');
const models = require('../models');
const { COOKIE_NAME, clearCookieOptions, cookieOptions, createSession, requireAnalyst } = require('../middleware/auth');
const { generateDataset, persistDataset } = require('../services/generator');
const { runDetection } = require('../services/detection');
const { evaluate } = require('../services/evaluation');
const { buildGraph } = require('../services/graphBuilder');
const { parsePositiveInteger, validateTransaction } = require('../services/validation');

const router = express.Router();
const { Account, Link, Transaction, Ring, AccountRisk } = models;

function enabledDevelopmentRoutes() {
  return process.env.NODE_ENV !== 'production' && process.env.ENABLE_DEV_ENDPOINTS !== 'false';
}

router.post('/auth/login', (req, res) => {
  if (process.env.NODE_ENV === 'production'
    && (!process.env.SESSION_SECRET || !process.env.ANALYST_USERNAME || !process.env.ANALYST_PASSWORD)) {
    return res.status(503).json({ error: 'Analyst authentication is not configured for production' });
  }
  const username = process.env.ANALYST_USERNAME || 'analyst';
  const password = process.env.ANALYST_PASSWORD || 'fraudgraph-dev';
  if (!req.body || req.body.username !== username || req.body.password !== password) {
    return res.status(401).json({ error: 'Invalid analyst credentials' });
  }
  res.cookie(COOKIE_NAME, createSession(username), cookieOptions());
  return res.json({ authenticated: true, username });
});

router.post('/auth/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, clearCookieOptions());
  return res.json({ authenticated: false });
});

router.get('/auth/session', requireAnalyst, (req, res) => res.json({
  authenticated: true,
  username: req.analyst,
  developmentEndpoints: enabledDevelopmentRoutes()
}));

router.use(requireAnalyst);

if (enabledDevelopmentRoutes()) {
  router.post('/generate', async (req, res, next) => {
    try {
      const { seed, accounts = 300, ringsPerPattern = 2 } = req.body || {};
      if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
        return res.status(400).json({ error: 'seed must be an integer from 0 to 4294967295' });
      }
      const dataset = generateDataset({ seed, accounts, ringsPerPattern });
      await persistDataset(dataset, models);
      return res.status(201).json(dataset.summary);
    } catch (error) {
      if (error.message.includes('must be')) return res.status(400).json({ error: error.message });
      return next(error);
    }
  });
}

router.post('/transactions', async (req, res, next) => {
  try {
    const batch = Array.isArray(req.body) ? req.body : [req.body];
    if (!batch.length || batch.length > 5000) return res.status(400).json({ error: 'Submit between 1 and 5000 transactions' });
    const errors = batch.flatMap((transaction, index) =>
      validateTransaction(transaction).map((message) => `transactions[${index}]: ${message}`));
    if (errors.length) return res.status(400).json({ error: 'Invalid transaction payload', details: errors });

    let stored = 0;
    let skipped = 0;
    for (const transaction of batch) {
      const normalized = {
        ...transaction,
        txId: transaction.txId.trim(),
        from: transaction.from.trim(),
        to: transaction.to.trim(),
        ts: new Date(transaction.ts),
        source: 'ingested'
      };
      try {
        await Transaction.create(normalized);
        stored += 1;
      } catch (error) {
        if (error.code === 11000) {
          skipped += 1;
          continue;
        }
        throw error;
      }
      const timestamp = normalized.ts;
      await Promise.all([
        Account.updateOne({ accountId: normalized.from }, {
          $setOnInsert: { accountId: normalized.from, createdAt: timestamp, type: 'customer', source: 'ingested' }
        }, { upsert: true }),
        Account.updateOne({ accountId: normalized.to }, {
          $setOnInsert: { accountId: normalized.to, createdAt: timestamp, type: 'customer', source: 'ingested' }
        }, { upsert: true })
      ]);
      if (normalized.deviceId) {
        await Link.updateOne(
          { accountId: normalized.from, nodeType: 'device', nodeId: normalized.deviceId },
          {
            $setOnInsert: { firstSeen: timestamp, source: 'ingested' },
            $set: { lastSeen: timestamp },
            $inc: { count: 1 }
          },
          { upsert: true }
        );
      }
      if (normalized.instrumentHash) {
        await Link.updateOne(
          { accountId: normalized.from, nodeType: 'instrument', nodeId: normalized.instrumentHash },
          {
            $setOnInsert: { firstSeen: timestamp, source: 'ingested' },
            $set: { lastSeen: timestamp },
            $inc: { count: 1 }
          },
          { upsert: true }
        );
      }
    }
    return res.status(201).json({ stored, skipped, total: batch.length });
  } catch (error) {
    return next(error);
  }
});

router.post('/detect', async (req, res, next) => {
  try {
    const body = req.body || {};
    const windowHours = body.windowHours === undefined
      ? config.windowHours
      : parsePositiveInteger(body.windowHours, 'windowHours', 8760);
    const thresholds = body.thresholds || {};
    const allowed = [
      'hubDeviceMinAccounts',
      'hubInstrumentMinAccounts',
      'clusterMinAccounts',
      'resourceDegreeCap',
      'cycleMinLength',
      'cycleMaxLength',
      'cycleDegreeCap',
      'muleMinSenders',
      'muleMaxHours'
    ];
    const overrides = {};
    for (const [key, value] of Object.entries(thresholds)) {
      if (!allowed.includes(key)) return res.status(400).json({ error: `Unknown detection threshold: ${key}` });
      overrides[key] = parsePositiveInteger(value, key, 100000);
    }
    if (overrides.cycleMinLength !== undefined && overrides.cycleMaxLength !== undefined
      && overrides.cycleMinLength > overrides.cycleMaxLength) {
      return res.status(400).json({ error: 'cycleMinLength cannot exceed cycleMaxLength' });
    }
    if (thresholds.cycleAmountTolerance !== undefined) {
      const tolerance = Number(thresholds.cycleAmountTolerance);
      if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 1) {
        return res.status(400).json({ error: 'cycleAmountTolerance must be greater than 0 and no greater than 1' });
      }
      overrides.cycleAmountTolerance = tolerance;
    }
    if (thresholds.muleMinOutflowRatio !== undefined) {
      const ratio = Number(thresholds.muleMinOutflowRatio);
      if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 1) {
        return res.status(400).json({ error: 'muleMinOutflowRatio must be greater than 0 and no greater than 1' });
      }
      overrides.muleMinOutflowRatio = ratio;
    }
    return res.json(await runDetection(models, { windowHours, config: overrides }));
  } catch (error) {
    if (error.message.includes('must be')) return res.status(400).json({ error: error.message });
    return next(error);
  }
});

router.get('/rings', async (req, res, next) => {
  try {
    const query = {};
    if (req.query.status !== undefined) {
      if (!['open', 'confirmed', 'false_positive'].includes(req.query.status)) {
        return res.status(400).json({ error: 'status must be open, confirmed, or false_positive' });
      }
      query.status = req.query.status;
    }
    if (req.query.minScore !== undefined) {
      const minScore = Number(req.query.minScore);
      if (!Number.isFinite(minScore) || minScore < 0 || minScore > 100) {
        return res.status(400).json({ error: 'minScore must be between 0 and 100' });
      }
      query.score = { $gte: minScore };
    }
    const rings = await Ring.find(query).sort({ score: -1, detectedAt: -1 }).lean();
    return res.json({ rings, synthetic: true });
  } catch (error) {
    return next(error);
  }
});

router.get('/rings/:id', async (req, res, next) => {
  try {
    const ring = await Ring.findOne({ ringId: req.params.id }).lean();
    if (!ring) return res.status(404).json({ error: 'Ring not found' });
    return res.json(ring);
  } catch (error) {
    return next(error);
  }
});

router.post('/rings/:id/review', async (req, res, next) => {
  try {
    const { outcome, note = '' } = req.body || {};
    if (!['confirmed', 'false_positive'].includes(outcome)) {
      return res.status(400).json({ error: "outcome must be 'confirmed' or 'false_positive'" });
    }
    if (typeof note !== 'string' || note.length > 1000) {
      return res.status(400).json({ error: 'note must be a string of at most 1000 characters' });
    }
    const ring = await Ring.findOneAndUpdate(
      { ringId: req.params.id },
      { $set: { status: outcome, reviewNote: note.trim() } },
      { new: true, runValidators: true }
    ).lean();
    if (!ring) return res.status(404).json({ error: 'Ring not found' });
    return res.json(ring);
  } catch (error) {
    return next(error);
  }
});

router.get('/accounts/:id/risk', async (req, res, next) => {
  try {
    const account = await Account.findOne({ accountId: req.params.id }, { accountId: 1 }).lean();
    if (!account) return res.status(404).json({ error: 'Account not found' });
    const risk = await AccountRisk.findOne({ accountId: req.params.id }).lean();
    return res.json(risk || {
      accountId: req.params.id,
      score: 0,
      band: 'low',
      reasons: [],
      ringIds: []
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/graph/:accountId', async (req, res, next) => {
  try {
    const depth = req.query.depth === undefined ? 1 : Number(req.query.depth);
    if (!Number.isInteger(depth) || depth < 1 || depth > 3) {
      return res.status(400).json({ error: 'depth must be an integer from 1 to 3' });
    }
    const account = await Account.findOne({ accountId: req.params.accountId }).lean();
    if (!account) return res.status(404).json({ error: 'Account not found' });
    const graph = await buildGraph({ ...models, windowHours: config.windowHours });
    const nodes = new Map();
    const links = [];
    const visited = new Set([req.params.accountId]);
    let frontier = [req.params.accountId];
    const maxNodes = 200;
    const maxLinks = 500;
    const addAccount = (accountId) => {
      if (nodes.has(accountId)) return true;
      if (nodes.size >= maxNodes) return false;
      nodes.set(accountId, { id: accountId, type: graph.accountTypes.get(accountId) || 'customer' });
      return true;
    };
    addAccount(req.params.accountId);

    for (let level = 0; level < depth; level += 1) {
      const next = [];
      for (const accountId of frontier) {
        for (const resource of graph.accountToResources.get(accountId) || []) {
          if (links.length >= maxLinks) break;
          const item = graph.resourceToAccounts.get(resource);
          const resourceId = `${item.nodeType}:${item.nodeId}`;
          if (!nodes.has(resourceId) && nodes.size >= maxNodes) continue;
          if (!nodes.has(resourceId)) nodes.set(resourceId, { id: resourceId, type: item.nodeType, public: item.isPublic });
          links.push({ source: accountId, target: resourceId, type: `USES_${item.nodeType.toUpperCase()}` });
          if (item.isPublic || item.accounts.size > config.resourceDegreeCap) continue;
          for (const related of item.accounts) {
            if (related === accountId) continue;
            if (!addAccount(related)) continue;
            if (!visited.has(related)) {
              visited.add(related);
              next.push(related);
            }
          }
        }
        for (const tx of graph.transfers) {
          if (links.length >= maxLinks) break;
          if (tx.from !== accountId && tx.to !== accountId) continue;
          if (!addAccount(tx.from) || !addAccount(tx.to)) continue;
          links.push({
            source: tx.from,
            target: tx.to,
            type: 'TRANSFER',
            amount: tx.amount,
            ts: new Date(tx.ts).toISOString(),
            txId: tx.txId
          });
          const related = tx.from === accountId ? tx.to : tx.from;
          if (!visited.has(related)) {
            visited.add(related);
            next.push(related);
          }
        }
      }
      frontier = next;
    }
    const uniqueLinks = [...new Map(links.map((link) => [
      link.type === 'TRANSFER' ? link.txId : `${link.source}:${link.target}:${link.type}`,
      link
    ])).values()];
    return res.json({ nodes: [...nodes.values()], links: uniqueLinks, depth });
  } catch (error) {
    return next(error);
  }
});

if (enabledDevelopmentRoutes()) {
  router.get('/evaluate', async (req, res, next) => {
    try {
      const threshold = req.query.threshold === undefined ? 60 : Number(req.query.threshold);
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
        return res.status(400).json({ error: 'threshold must be between 0 and 100' });
      }
      return res.json(await evaluate(models, threshold));
    } catch (error) {
      return next(error);
    }
  });
}

router.post('/rings/:id/explain', async (req, res, next) => {
  try {
    const ring = await Ring.findOne({ ringId: req.params.id }).lean();
    if (!ring) return res.status(404).json({ error: 'Ring not found' });
    const evidence = ring.evidence;
    const summary = `${ring.pattern.replaceAll('_', ' ')} involving ${ring.members.length} accounts; ` +
      evidence.map((item) => item.reason).filter(Boolean).join('; ');
    const apiUrl = process.env.EXPLAINER_API_URL;
    if (!apiUrl) return res.json({ summary, mode: 'evidence_template' });
    if (!process.env.EXPLAINER_API_KEY || !process.env.EXPLAINER_MODEL) {
      return res.status(503).json({ error: 'Explainer requires EXPLAINER_API_KEY and EXPLAINER_MODEL when EXPLAINER_API_URL is set' });
    }
    let endpoint;
    try {
      endpoint = new URL(apiUrl);
    } catch {
      return res.status(500).json({ error: 'EXPLAINER_API_URL is invalid' });
    }
    if (!['https:', 'http:'].includes(endpoint.protocol)) {
      return res.status(500).json({ error: 'EXPLAINER_API_URL must use HTTP or HTTPS' });
    }
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.EXPLAINER_API_KEY}`
      },
      body: JSON.stringify({
        model: process.env.EXPLAINER_MODEL,
        messages: [
          { role: 'system', content: 'Summarize only the supplied stored evidence in plain English. Do not decide whether fraud occurred or add facts.' },
          { role: 'user', content: JSON.stringify({ pattern: ring.pattern, members: ring.members.length, evidence }) }
        ],
        temperature: 0
      }),
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) return res.status(502).json({ error: `Explainer provider returned HTTP ${response.status}` });
    const result = await response.json();
    const providerSummary = result.choices && result.choices[0] && result.choices[0].message
      && result.choices[0].message.content;
    if (typeof providerSummary !== 'string' || !providerSummary.trim()) {
      return res.status(502).json({ error: 'Explainer provider returned no summary' });
    }
    return res.json({ summary: providerSummary.trim(), mode: 'configured_model' });
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return res.status(504).json({ error: 'Explainer provider timed out' });
    }
    return next(error);
  }
});

router.get('/health', (req, res) => res.json({ status: 'ok', synthetic: true }));

module.exports = router;
