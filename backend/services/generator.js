const crypto = require('node:crypto');
const { validateTransaction } = require('./validation');

const REFERENCE_TIME = new Date('2026-12-07T04:30:00.000Z');

function createRandom(seed) {
  let state = Number(seed) >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function generateDataset({ seed, accounts: accountCount, ringsPerPattern }) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('seed must be an integer from 0 to 4294967295');
  }
  const random = createRandom(seed);
  const generatedAccounts = [];
  const links = [];
  const transactions = [];
  const groundTruth = [];
  const ringSummaries = [];
  const usedAccounts = new Set();
  let accountSequence = 0;
  let transactionSequence = 0;

  const createAccount = (type = 'customer', recent = false) => {
    accountSequence += 1;
    const accountId = `acct-${seed}-${String(accountSequence).padStart(6, '0')}`;
    generatedAccounts.push({
      accountId,
      type,
      source: 'synthetic',
      createdAt: new Date(REFERENCE_TIME.getTime() - (
        recent ? 1 + Math.floor(random() * 5) : 10 + Math.floor(random() * 180)
      ) * 86400000)
    });
    return accountId;
  };
  const createTransaction = (from, to, amount, offsetMinutes, extras = {}) => {
    transactionSequence += 1;
    const transaction = {
      txId: `syn-${String(transactionSequence).padStart(8, '0')}`,
      from,
      to,
      amount,
      ts: new Date(REFERENCE_TIME.getTime() + offsetMinutes * 60000),
      source: 'synthetic',
      ...extras
    };
    const errors = validateTransaction(transaction);
    if (errors.length) throw new Error(`Generator produced invalid transaction: ${errors.join(', ')}`);
    transactions.push(transaction);
    return transaction;
  };
  const linkResource = (accountId, nodeType, nodeId, isPublic = false) => {
    links.push({
      accountId,
      nodeType,
      nodeId,
      firstSeen: new Date(REFERENCE_TIME.getTime() - 86400000),
      lastSeen: REFERENCE_TIME,
      count: 1,
      isPublic,
      source: 'synthetic'
    });
  };
  const reserveMembers = (count) => {
    const members = [];
    for (let index = 0; index < count; index += 1) {
      const accountId = createAccount('customer', true);
      usedAccounts.add(accountId);
      members.push(accountId);
    }
    return members;
  };
  const labelRing = (members, pattern, ringLabel) => {
    for (const accountId of members) groundTruth.push({ accountId, pattern, ringLabel, seed, source: 'synthetic' });
    ringSummaries.push({ ringLabel, pattern, memberCount: members.length });
  };
  const countInRange = (minimum, maximum) => minimum + Math.floor(random() * (maximum - minimum + 1));
  const patterns = ['shared_device', 'shared_instrument', 'circular_transfers', 'mule_fan_in_fan_out'];

  if (!Number.isSafeInteger(accountCount) || accountCount < 40 || accountCount > 10000) {
    throw new Error('accounts must be an integer between 40 and 10000');
  }
  if (!Number.isSafeInteger(ringsPerPattern) || ringsPerPattern < 1 || ringsPerPattern > 20) {
    throw new Error('ringsPerPattern must be an integer between 1 and 20');
  }

  const merchant = createAccount('merchant');
  for (const pattern of patterns) {
    for (let ringIndex = 0; ringIndex < ringsPerPattern; ringIndex += 1) {
      const label = `${pattern}-${ringIndex + 1}`;
      if (pattern === 'shared_device') {
        const members = reserveMembers(countInRange(5, 8));
        const deviceId = `device-${label}`;
        for (const member of members) linkResource(member, 'device', deviceId);
        for (let index = 0; index < members.length - 1; index += 1) {
          createTransaction(members[index], members[index + 1], 5000 + Math.floor(random() * 300), -45 + index * 2);
        }
        labelRing(members, pattern, label);
      } else if (pattern === 'shared_instrument') {
        const members = reserveMembers(countInRange(4, 6));
        const instrumentHash = `instrument-${label}`;
        for (const member of members) linkResource(member, 'instrument', instrumentHash);
        for (let index = 0; index < members.length - 1; index += 1) {
          createTransaction(members[index], members[index + 1], 3500 + Math.floor(random() * 250), -40 + index * 2);
        }
        labelRing(members, pattern, label);
      } else if (pattern === 'circular_transfers') {
        const members = reserveMembers(countInRange(3, 5));
        const amount = 10000 + Math.floor(random() * 10000);
        for (let index = 0; index < members.length; index += 1) {
          const next = members[(index + 1) % members.length];
          createTransaction(members[index], next, Math.round(amount * (0.96 + random() * 0.08)), -90 + index * 3);
        }
        labelRing(members, pattern, label);
      } else {
        const senderCount = countInRange(8, 12);
        const senders = reserveMembers(senderCount);
        const mule = createAccount('customer', true);
        usedAccounts.add(mule);
        const received = [];
        for (let index = 0; index < senders.length; index += 1) {
          received.push(createTransaction(senders[index], mule, 8000 + Math.floor(random() * 2000), -70 + index));
        }
        const total = received.reduce((sum, tx) => sum + tx.amount, 0);
        createTransaction(mule, merchant, Math.floor(total * 0.82), -30);
        labelRing([...senders, mule], pattern, label);
      }
    }
  }

  const ringAccountCount = usedAccounts.size;
  if (accountCount < ringAccountCount + 20) {
    throw new Error(`accounts must be at least ${ringAccountCount + 20} for this seed and ring count`);
  }

  while (generatedAccounts.length < accountCount - 1) createAccount();

  const innocentCustomers = generatedAccounts.filter((account) => account.type === 'customer' && !usedAccounts.has(account.accountId));
  const familyCount = Math.min(3, innocentCustomers.length);
  const family = innocentCustomers.slice(0, familyCount);
  const familyDevice = `device-family-${seed}`;
  for (const account of family) linkResource(account.accountId, 'device', familyDevice);

  const parentAccounts = innocentCustomers.slice(familyCount, familyCount + 2);
  for (const account of parentAccounts) linkResource(account.accountId, 'instrument', `instrument-family-${seed}`);
  if (parentAccounts.length === 2) {
    createTransaction(parentAccounts[0].accountId, parentAccounts[1].accountId, 1200, -25);
  }

  const kioskAccounts = innocentCustomers.slice(familyCount + parentAccounts.length, familyCount + parentAccounts.length + 24);
  for (const account of kioskAccounts) linkResource(account.accountId, 'device', `public-kiosk-${seed}`, true);

  const business = createAccount();
  const businessSenders = innocentCustomers.slice(-Math.min(10, innocentCustomers.length));
  for (let index = 0; index < businessSenders.length; index += 1) {
    createTransaction(businessSenders[index].accountId, business, 1500 + index * 10, -180 + index);
  }

  const merchantAccounts = generatedAccounts.filter((account) => account.type === 'merchant');
  for (let index = 0; index < 30; index += 1) {
    const customer = innocentCustomers[Math.floor(random() * innocentCustomers.length)];
    createTransaction(customer.accountId, merchantAccounts[0].accountId, 500 + Math.floor(random() * 2000), -15 - index);
  }
  const hash = crypto.createHash('sha256')
    .update(`${seed}:${accountCount}:${ringsPerPattern}`)
    .digest('hex').slice(0, 20);
  return {
    datasetId: hash,
    accounts: generatedAccounts,
    links,
    transactions,
    groundTruth,
    ringSummaries,
    summary: {
      datasetId: hash,
      seed,
      accountCount: generatedAccounts.length,
      transactionCount: transactions.length,
      linkCount: links.length,
      plantedRingCount: ringSummaries.length,
      ringsPerPattern,
      synthetic: true
    }
  };
}

async function persistDataset(data, models) {
  const { Account, Link, Transaction, GroundTruth, AccountRisk, Ring } = models;
  await Promise.all([
    Account.deleteMany({ source: 'synthetic' }),
    Link.deleteMany({ source: 'synthetic' }),
    Transaction.deleteMany({ source: 'synthetic' }),
    GroundTruth.deleteMany({ source: 'synthetic' }),
    AccountRisk.deleteMany({}),
    Ring.deleteMany({ status: 'open' })
  ]);
  if (data.accounts.length) await Account.insertMany(data.accounts, { ordered: true });
  if (data.links.length) await Link.insertMany(data.links, { ordered: true });
  if (data.transactions.length) await Transaction.insertMany(data.transactions, { ordered: true });
  if (data.groundTruth.length) await GroundTruth.insertMany(data.groundTruth, { ordered: true });
}

module.exports = { REFERENCE_TIME, generateDataset, persistDataset };
