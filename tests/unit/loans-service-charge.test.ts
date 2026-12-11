import { describe, it, expect } from 'vitest';
import {
  calculateLoanServiceCharge,
  computeNextRenewalDate,
} from '@/server/engines/loans';
import { bsFromAd } from '@/server/engines/bs';

describe('calculateLoanServiceCharge', () => {
  it('returns flat Rs. 500 when 1% is below 500', () => {
    expect(calculateLoanServiceCharge(10000).toNumber()).toBe(500);
    expect(calculateLoanServiceCharge(30000).toNumber()).toBe(500);
    expect(calculateLoanServiceCharge(49999).toNumber()).toBe(500);
  });

  it('returns Rs. 500 when 1% equals 500', () => {
    expect(calculateLoanServiceCharge(50000).toNumber()).toBe(500);
  });

  it('returns 1% when 1% is greater than Rs. 500', () => {
    expect(calculateLoanServiceCharge(75000).toNumber()).toBe(750);
    expect(calculateLoanServiceCharge(100000).toNumber()).toBe(1000);
    expect(calculateLoanServiceCharge(250500).toNumber()).toBe(2505);
  });

  it('returns 0 for zero or negative amounts', () => {
    expect(calculateLoanServiceCharge(0).toNumber()).toBe(0);
    expect(calculateLoanServiceCharge(-5000).toNumber()).toBe(0);
  });
});

describe('computeNextRenewalDate', () => {
  it('advances the date by exactly 1 BS year', () => {
    const start = new Date('2026-04-14T00:00:00.000Z'); // 2083-01-01 BS
    const startBs = bsFromAd(start);
    const next = computeNextRenewalDate(start);
    const nextBs = bsFromAd(next);

    expect(nextBs.year).toBe(startBs.year + 1);
    expect(nextBs.month).toBe(startBs.month);
    expect(nextBs.day).toBe(startBs.day);
  });
});
