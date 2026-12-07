const mongoose = require('mongoose');

const accountSchema = new mongoose.Schema({
  accountId: { type: String, required: true, unique: true, index: true },
  createdAt: { type: Date, required: true },
  type: { type: String, enum: ['customer', 'merchant'], default: 'customer' },
  source: { type: String, enum: ['synthetic', 'ingested'], default: 'ingested' }
}, { versionKey: false });

const linkSchema = new mongoose.Schema({
  accountId: { type: String, required: true },
  nodeType: { type: String, required: true, enum: ['device', 'instrument'] },
  nodeId: { type: String, required: true },
  firstSeen: { type: Date, required: true },
  lastSeen: { type: Date, required: true },
  count: { type: Number, default: 1 },
  isPublic: { type: Boolean, default: false },
  source: { type: String, enum: ['synthetic', 'ingested'], default: 'ingested' }
}, { versionKey: false });
linkSchema.index({ accountId: 1, nodeType: 1, nodeId: 1 }, { unique: true });
linkSchema.index({ nodeType: 1, nodeId: 1 });

const transactionSchema = new mongoose.Schema({
  txId: { type: String, required: true, unique: true, index: true },
  from: { type: String, required: true, index: true },
  to: { type: String, required: true, index: true },
  amount: { type: Number, required: true, min: 1 },
  ts: { type: Date, required: true, index: true },
  deviceId: String,
  instrumentHash: String,
  source: { type: String, enum: ['synthetic', 'ingested'], default: 'ingested' }
}, { versionKey: false });

const ringSchema = new mongoose.Schema({
  ringId: { type: String, required: true, unique: true },
  members: { type: [String], required: true },
  pattern: { type: String, required: true },
  score: { type: Number, required: true },
  evidence: { type: [mongoose.Schema.Types.Mixed], default: [] },
  status: { type: String, enum: ['open', 'confirmed', 'false_positive'], default: 'open' },
  detectedAt: { type: Date, required: true },
  reviewNote: { type: String, default: '' }
}, { versionKey: false });
ringSchema.index({ status: 1, score: -1 });

const accountRiskSchema = new mongoose.Schema({
  accountId: { type: String, required: true, unique: true },
  score: { type: Number, required: true },
  band: { type: String, enum: ['low', 'medium', 'high'], required: true },
  reasons: { type: [String], default: [] },
  ringIds: { type: [String], default: [] },
  updatedAt: { type: Date, required: true }
}, { versionKey: false });

const groundTruthSchema = new mongoose.Schema({
  accountId: { type: String, required: true },
  ringLabel: { type: String, required: true },
  pattern: { type: String, required: true },
  seed: { type: Number, required: true },
  source: { type: String, enum: ['synthetic'], default: 'synthetic' }
}, { versionKey: false });
groundTruthSchema.index({ accountId: 1, ringLabel: 1 }, { unique: true });

const models = {
  Account: mongoose.models.Account || mongoose.model('Account', accountSchema),
  Link: mongoose.models.Link || mongoose.model('Link', linkSchema),
  Transaction: mongoose.models.Transaction || mongoose.model('Transaction', transactionSchema),
  Ring: mongoose.models.Ring || mongoose.model('Ring', ringSchema),
  AccountRisk: mongoose.models.AccountRisk || mongoose.model('AccountRisk', accountRiskSchema),
  GroundTruth: mongoose.models.GroundTruth || mongoose.model('GroundTruth', groundTruthSchema)
};

module.exports = models;
