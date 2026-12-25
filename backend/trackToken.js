const crypto = require('crypto');

function encode(value) {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function makeTrackToken(orderNumber, secret) {
  if (typeof orderNumber !== 'string' || !orderNumber || typeof secret !== 'string' || !secret) {
    throw new TypeError('Sipariş numarası ve gizli anahtar gereklidir.');
  }
  const signature = crypto.createHmac('sha256', secret)
    .update(`track:${orderNumber}`, 'utf8')
    .digest('base64url')
    .slice(0, 22);
  return `${encode(orderNumber)}.${signature}`;
}

function readTrackToken(token, secret) {
  try {
    if (typeof token !== 'string' || token.length > 200 || typeof secret !== 'string' || !secret) return null;
    const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{22})$/.exec(token);
    if (!match) return null;
    const orderNumber = Buffer.from(match[1], 'base64url').toString('utf8');
    if (!orderNumber || encode(orderNumber) !== match[1]) return null;
    const expected = Buffer.from(makeTrackToken(orderNumber, secret).split('.')[1], 'ascii');
    const actual = Buffer.from(match[2], 'ascii');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected) ? orderNumber : null;
  } catch {
    return null;
  }
}

module.exports = { makeTrackToken, readTrackToken };
