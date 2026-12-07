const PATTERNS = Object.freeze([
  'shared_device',
  'shared_instrument',
  'circular_transfers',
  'mule_fan_in_fan_out',
  'cluster'
]);

function validateTransaction(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return ['Each transaction must be an object'];
  }
  for (const key of ['txId', 'from', 'to']) {
    if (typeof input[key] !== 'string' || !input[key].trim()) errors.push(`${key} is required`);
  }
  if (typeof input.from === 'string' && typeof input.to === 'string'
    && input.from.trim() === input.to.trim()) errors.push('from and to must differ');
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) errors.push('amount must be a positive integer in paise');
  if (!Number.isFinite(Date.parse(input.ts))) errors.push('ts must be a valid timestamp');
  for (const key of ['deviceId', 'instrumentHash']) {
    if (input[key] !== undefined && typeof input[key] !== 'string') errors.push(`${key} must be a string`);
  }
  return errors;
}

function parsePositiveInteger(value, name, maximum) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || (maximum && parsed > maximum)) {
    throw new Error(`${name} must be a positive integer${maximum ? ` no greater than ${maximum}` : ''}`);
  }
  return parsed;
}

module.exports = { PATTERNS, parsePositiveInteger, validateTransaction };
