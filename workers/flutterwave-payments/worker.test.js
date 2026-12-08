import test from 'node:test';
import assert from 'node:assert/strict';
import { isTestConfiguration, paymentCreditResult, paymentMatchesOrder, paymentOrderCanBeVerified, safeEqual } from './src/index.js';
import { isAccountEligible } from '../shared/accountStatus.js';

const order = {
  tx_ref: 'FB-test-reference',
  amount: 500,
  currency: 'NGN'
};

test('accepts only an exactly matching successful Flutterwave transaction', () => {
  assert.equal(paymentMatchesOrder({
    id: 12345,
    status: 'successful',
    tx_ref: order.tx_ref,
    amount: 500,
    currency: 'NGN'
  }, order), true);
});

test('rejects wrong amount, currency, reference, and unsuccessful status', () => {
  assert.equal(paymentMatchesOrder({ status: 'successful', tx_ref: order.tx_ref, amount: 499, currency: 'NGN' }, order), false);
  assert.equal(paymentMatchesOrder({ status: 'successful', tx_ref: order.tx_ref, amount: 500, currency: 'USD' }, order), false);
  assert.equal(paymentMatchesOrder({ status: 'successful', tx_ref: 'another-ref', amount: 500, currency: 'NGN' }, order), false);
  assert.equal(paymentMatchesOrder({ status: 'pending', tx_ref: order.tx_ref, amount: 500, currency: 'NGN' }, order), false);
});

test('accepts a complete test-only configuration', () => {
  assert.equal(isTestConfiguration({
    FLW_MODE: 'test',
    FLW_SECRET_KEY: 'FLWSECK_TEST-example',
    FLW_WEBHOOK_SECRET: 'random-webhook-secret',
    FACEBOOM_APP_URL: 'https://faceboom-46273.web.app',
    PAYMENTS_DB: {}
  }), true);
});

test('refuses live keys, missing secrets, missing database, or live mode', () => {
  const valid = {
    FLW_MODE: 'test',
    FLW_SECRET_KEY: 'FLWSECK_TEST-example',
    FLW_WEBHOOK_SECRET: 'random-webhook-secret',
    FACEBOOM_APP_URL: 'https://faceboom-46273.web.app',
    PAYMENTS_DB: {}
  };
  assert.equal(isTestConfiguration({ ...valid, FLW_MODE: 'live' }), false);
  assert.equal(isTestConfiguration({ ...valid, FLW_SECRET_KEY: 'FLWSECK-example' }), false);
  assert.equal(isTestConfiguration({ ...valid, FLW_WEBHOOK_SECRET: '' }), false);
  assert.equal(isTestConfiguration({ ...valid, PAYMENTS_DB: null }), false);
});

test('compares webhook secrets without accepting different values', () => {
  assert.equal(safeEqual('webhook-secret', 'webhook-secret'), true);
  assert.equal(safeEqual('webhook-secret', 'wrong-secret'), false);
  assert.equal(safeEqual('short', 'longer'), false);
  assert.equal(safeEqual('', ''), true);
});


test('reports coins as added only when this verification inserts the unique ledger entry', () => {
  assert.deepEqual(paymentCreditResult(250, 1, 250), {
    verified: true, balance: 250, coinsAdded: 250, alreadyCredited: false
  });
  assert.deepEqual(paymentCreditResult(250, 0, 250), {
    verified: true, balance: 250, coinsAdded: 0, alreadyCredited: true
  });
});


test('allows verification only for pending orders or already-paid idempotent retries', () => {
  assert.equal(paymentOrderCanBeVerified({ status: 'pending' }), true);
  assert.equal(paymentOrderCanBeVerified({ status: 'paid' }), true);
  assert.equal(paymentOrderCanBeVerified({ status: 'failed' }), false);
  assert.equal(paymentOrderCanBeVerified(null), false);
});


test('account eligibility fails closed when status is missing or invalid', () => {
  assert.equal(isAccountEligible({ accountStatus: { stringValue: 'active' } }), true);
  assert.equal(isAccountEligible({ accountStatus: { stringValue: 'banned' } }), false);
  assert.equal(isAccountEligible({}), false);
  assert.equal(isAccountEligible({ accountStatus: { stringValue: 'suspended' } }), false);
  assert.equal(isAccountEligible({ accountStatus: { stringValue: 'suspended' }, suspensionUntil: { timestampValue: 'not-a-date' } }), false);
});

test('expired temporary suspensions regain access but future suspensions remain blocked', () => {
  const now = Date.parse('2026-12-08T12:00:00.000Z');
  assert.equal(isAccountEligible({ accountStatus: { stringValue: 'suspended' }, suspensionUntil: { timestampValue: '2026-12-08T11:59:59.000Z' } }, now), true);
  assert.equal(isAccountEligible({ accountStatus: { stringValue: 'suspended' }, suspensionUntil: { timestampValue: '2026-12-08T12:00:01.000Z' } }, now), false);
});
