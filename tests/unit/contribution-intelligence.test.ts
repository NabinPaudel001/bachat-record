import { describe, it, expect } from 'vitest';
import {
  getEligibleContributionMonths,
  calculateMemberContributionCapacity,
  buildOpeningContributionDuesAndFines,
} from '@/server/engines/contributions';
import { adFromBs } from '@/server/engines/bs';

describe('Join-Date Intelligent Contribution & Fine Calculation', () => {
  it('computes exact eligible months from join BS month to target BS month', () => {
    // Joined Kartik 2083 (month 7), current Poush 2083 (month 9) => 3 months (7, 8, 9)
    const months = getEligibleContributionMonths(2083, 7, 2083, 9, 10);
    expect(months).toHaveLength(3);
    expect(months.map((m) => `${m.bsYear}-${m.bsMonth}`)).toEqual([
      '2083-7',
      '2083-8',
      '2083-9',
    ]);

    // Join month in the future => 0 months
    expect(getEligibleContributionMonths(2083, 10, 2083, 9, 10)).toHaveLength(0);
  });

  it('rejects 10 months of contributions for a member who joined 2 months ago', () => {
    // Joined Kartik 2083 (2083-07), today is Poush 2083 (2083-09-05) -> 3 eligible months (max NPR 3,000)
    const today = adFromBs(2083, 9, 5);
    expect(() =>
      buildOpeningContributionDuesAndFines({
        joinBsYear: 2083,
        joinBsMonth: 7,
        upToYear: 2083,
        upToMonth: 9,
        monthlyAmount: 1000,
        accumulatedAmount: 10000, // 10 months!
        dueAmount: 0,
        fineAmountTotal: 0,
        graceDay: 10,
        today,
        unitFineAmount: 200,
      })
    ).toThrow(/exceeds the maximum 3 eligible month/);
  });

  it('rejects fines exceeding the number of finable months past grace period since join date', () => {
    // Joined Kartik 2083 (2083-07), today is Poush 2083 (2083-09-05)
    // Kartik grace ends Mangsir 10 (past); Mangsir grace ends Poush 10 (NOT past yet on Poush 5); Poush grace ends Magh 10 (NOT past)
    // So only 1 month (Kartik) is finable -> max fine NPR 200
    const today = adFromBs(2083, 9, 5);
    const cap = calculateMemberContributionCapacity({
      joinBsYear: 2083,
      joinBsMonth: 7,
      upToYear: 2083,
      upToMonth: 9,
      monthlyAmount: 1000,
      graceDay: 10,
      today,
      unitFineAmount: 200,
    });
    expect(cap.maxFineCount).toBe(1);
    expect(cap.maxFineAmount.toNumber()).toBe(200);

    expect(() =>
      buildOpeningContributionDuesAndFines({
        joinBsYear: 2083,
        joinBsMonth: 7,
        upToYear: 2083,
        upToMonth: 9,
        monthlyAmount: 1000,
        accumulatedAmount: 1000,
        dueAmount: 2000,
        fineAmountTotal: 600, // 3 fines impossible!
        graceDay: 10,
        today,
        unitFineAmount: 200,
      })
    ).toThrow(/exceeds the maximum 1 overdue month/);
  });

  it('maps dues chronologically within join-date bounds and links fines to exact overdue month', () => {
    // Joined Bhadra 2083 (month 5), today is Poush 15, 2083 (month 9, day 15)
    // Eligible months: 5, 6, 7, 8, 9 (5 months)
    // Finable months on Poush 15: 5 (grace Ashoj 10), 6 (grace Kartik 10), 7 (grace Mangsir 10), 8 (grace Poush 10) -> 4 months
    const today = adFromBs(2083, 9, 15);
    const plan = buildOpeningContributionDuesAndFines({
      joinBsYear: 2083,
      joinBsMonth: 5,
      upToYear: 2083,
      upToMonth: 9,
      monthlyAmount: 1000,
      accumulatedAmount: 3000, // 3 paid -> months 5, 6, 7
      dueAmount: 2000, // 2 due -> months 8, 9
      fineAmountTotal: 200, // 1 fine -> should link to month 8 (oldest unpaid past-grace month!)
      graceDay: 10,
      today,
      unitFineAmount: 200,
    });

    expect(plan.dues).toHaveLength(5);
    expect(plan.dues.map((d) => ({ m: d.bsMonth, status: d.status }))).toEqual([
      { m: 5, status: 'PAID' },
      { m: 6, status: 'PAID' },
      { m: 7, status: 'PAID' },
      { m: 8, status: 'PENDING' },
      { m: 9, status: 'PENDING' },
    ]);

    expect(plan.fines).toHaveLength(1);
    expect(plan.fines[0]!.dueBsYear).toBe(2083);
    expect(plan.fines[0]!.dueBsMonth).toBe(8);
    expect(plan.fines[0]!.amount.toNumber()).toBe(200);
  });
});
