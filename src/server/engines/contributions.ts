import Decimal from 'decimal.js';
import { bsMonthRange, graceEndOf } from './bs';
import { bsMonthName } from '@/lib/format';

export interface MemberDueSeed {
  id: string;
  joinBsYear: number;
  joinBsMonth: number;
  monthlyAmount: Decimal | string | number;
}

export interface ContributionDueItem {
  id?: string;
  memberId: string;
  bsYear: number;
  bsMonth: number;
  monthStart: Date;
  graceEnd: Date;
  amount: Decimal;
  paidAmount: Decimal;
  status: 'PENDING' | 'PARTIAL' | 'PAID';
}

export interface FineItem {
  id?: string;
  memberId: string;
  type: 'CONTRIBUTION' | 'LOAN_INTEREST';
  amount: Decimal;
  paidAmount: Decimal;
  waivedAmount: Decimal;
  postedOn: Date;
  contributionDueId?: string | null;
  status: 'PENDING' | 'PARTIAL' | 'PAID' | 'WAIVED';
}

export interface ContributionAllocation {
  target: 'CONTRIBUTION_DUE' | 'CONTRIBUTION_FINE' | 'ADVANCE';
  dueId?: string;
  fineId?: string;
  amount: Decimal;
  bsYear?: number;
  bsMonth?: number;
}

export interface AllocationResult {
  allocations: ContributionAllocation[];
  remainingAmount: Decimal;
  newAdvanceBalance: Decimal;
  totalAllocatedToDues: Decimal;
  totalAllocatedToFines: Decimal;
}

/**
 * Generate all expected contribution dues for a member up to a target BS year and month.
 */
export function generateDues(
  member: MemberDueSeed,
  upToYear: number,
  upToMonth: number,
  graceDay: number = 10
): ContributionDueItem[] {
  const dues: ContributionDueItem[] = [];
  let y = member.joinBsYear;
  let m = member.joinBsMonth;
  const monthly = new Decimal(member.monthlyAmount.toString());

  while (y < upToYear || (y === upToYear && m <= upToMonth)) {
    const { start } = bsMonthRange(y, m);
    const graceEnd = graceEndOf(y, m, graceDay);

    dues.push({
      memberId: member.id,
      bsYear: y,
      bsMonth: m,
      monthStart: start,
      graceEnd,
      amount: monthly,
      paidAmount: new Decimal(0),
      status: 'PENDING',
    });

    m++;
    if (m > 12) {
      y++;
      m = 1;
    }
  }

  return dues;
}

/**
 * Check if a due qualifies for a late contribution fine.
 * Rule: BS month M due is late if not fully paid by the end of day 10 of month M+1 (graceEnd).
 */
export function fineDue(
  due: {
    id: string;
    memberId: string;
    amount: Decimal | string | number;
    paidAmount: Decimal | string | number;
    graceEnd: Date;
  },
  today: Date,
  fineAmount: Decimal | number = 200
): { memberId: string; contributionDueId: string; amount: Decimal; postedOn: Date } | null {
  const unpaid = new Decimal(due.amount.toString()).minus(new Decimal(due.paidAmount.toString()));
  if (unpaid.lte(0)) return null;

  // If today is past graceEnd (i.e. strictly greater than graceEnd date)
  if (today.getTime() > due.graceEnd.getTime()) {
    return {
      memberId: due.memberId,
      contributionDueId: due.id,
      amount: new Decimal(fineAmount.toString()),
      postedOn: new Date(today),
    };
  }

  return null;
}

/**
 * Payment allocation for contributions (Section 3.5):
 * 1. Oldest unpaid contribution due first (by BS year, month)
 * 2. Then unpaid contribution fines, oldest first (by postedOn)
 * 3. Any remainder becomes advance credit
 */
export function allocateContribution(
  paymentAmount: Decimal | string | number,
  dues: {
    id: string;
    bsYear: number;
    bsMonth: number;
    amount: Decimal | string | number;
    paidAmount: Decimal | string | number;
  }[],
  fines: {
    id: string;
    amount: Decimal | string | number;
    paidAmount: Decimal | string | number;
    waivedAmount?: Decimal | string | number;
    postedOn: Date;
  }[],
  advanceIn: Decimal | string | number = 0
): AllocationResult {
  let available = new Decimal(paymentAmount.toString()).plus(new Decimal(advanceIn.toString()));
  const allocations: ContributionAllocation[] = [];
  let totalDues = new Decimal(0);
  let totalFines = new Decimal(0);

  // 1. Sort dues oldest first (bsYear, bsMonth)
  const sortedDues = [...dues].sort((a, b) => {
    if (a.bsYear !== b.bsYear) return a.bsYear - b.bsYear;
    return a.bsMonth - b.bsMonth;
  });

  for (const due of sortedDues) {
    if (available.lte(0)) break;
    const dueAmount = new Decimal(due.amount.toString());
    const paid = new Decimal(due.paidAmount.toString());
    const owed = dueAmount.minus(paid);

    if (owed.gt(0)) {
      const allocate = Decimal.min(available, owed);
      allocations.push({
        target: 'CONTRIBUTION_DUE',
        dueId: due.id,
        amount: allocate,
        bsYear: due.bsYear,
        bsMonth: due.bsMonth,
      });
      available = available.minus(allocate);
      totalDues = totalDues.plus(allocate);
    }
  }

  // 2. Sort unpaid fines oldest first (postedOn)
  const sortedFines = [...fines].sort(
    (a, b) => a.postedOn.getTime() - b.postedOn.getTime()
  );

  for (const fine of sortedFines) {
    if (available.lte(0)) break;
    const fAmt = new Decimal(fine.amount.toString());
    const fPaid = new Decimal(fine.paidAmount.toString());
    const fWaived = new Decimal((fine.waivedAmount ?? 0).toString());
    const owed = fAmt.minus(fPaid).minus(fWaived);

    if (owed.gt(0)) {
      const allocate = Decimal.min(available, owed);
      allocations.push({
        target: 'CONTRIBUTION_FINE',
        fineId: fine.id,
        amount: allocate,
      });
      available = available.minus(allocate);
      totalFines = totalFines.plus(allocate);
    }
  }

  // 3. Remainder becomes advance credit
  let newAdvance = new Decimal(0);
  if (available.gt(0)) {
    allocations.push({
      target: 'ADVANCE',
      amount: available,
    });
    newAdvance = available;
    available = new Decimal(0);
  }

  return {
    allocations,
    remainingAmount: available,
    newAdvanceBalance: newAdvance,
    totalAllocatedToDues: totalDues,
    totalAllocatedToFines: totalFines,
  };
}

export interface EligibleContributionMonth {
  bsYear: number;
  bsMonth: number;
  monthStart: Date;
  graceEnd: Date;
}

export interface MemberContributionCapacity {
  eligibleMonths: EligibleContributionMonth[];
  eligibleMonthsCount: number;
  maxContributionAmount: Decimal;
  finableMonths: EligibleContributionMonth[];
  maxFineCount: number;
  maxFineAmount: Decimal;
}

/**
 * List all BS months from a member's join BS year/month up to target BS year/month (inclusive).
 * Returns empty if join month is after target month.
 */
export function getEligibleContributionMonths(
  joinBsYear: number,
  joinBsMonth: number,
  upToYear: number,
  upToMonth: number,
  graceDay: number = 10
): EligibleContributionMonth[] {
  const months: EligibleContributionMonth[] = [];
  let y = joinBsYear;
  let m = joinBsMonth;

  while (y < upToYear || (y === upToYear && m <= upToMonth)) {
    const { start } = bsMonthRange(y, m);
    const graceEnd = graceEndOf(y, m, graceDay);
    months.push({ bsYear: y, bsMonth: m, monthStart: start, graceEnd });
    m++;
    if (m > 12) {
      y++;
      m = 1;
    }
  }

  return months;
}

/**
 * Intelligently calculate a member's maximum eligible contribution months,
 * maximum contribution amount, and maximum finable months based on their join date.
 */
export function calculateMemberContributionCapacity(params: {
  joinBsYear: number;
  joinBsMonth: number;
  upToYear: number;
  upToMonth: number;
  monthlyAmount: Decimal | string | number;
  graceDay?: number;
  today: Date;
  unitFineAmount?: Decimal | string | number;
}): MemberContributionCapacity {
  const graceDay = params.graceDay ?? 10;
  const monthly = new Decimal(params.monthlyAmount.toString());
  const unitFine = new Decimal((params.unitFineAmount ?? 200).toString());

  const eligibleMonths = getEligibleContributionMonths(
    params.joinBsYear,
    params.joinBsMonth,
    params.upToYear,
    params.upToMonth,
    graceDay
  );

  const finableMonths = eligibleMonths.filter(
    (m) => params.today.getTime() > m.graceEnd.getTime()
  );

  return {
    eligibleMonths,
    eligibleMonthsCount: eligibleMonths.length,
    maxContributionAmount: monthly.times(eligibleMonths.length),
    finableMonths,
    maxFineCount: finableMonths.length,
    maxFineAmount: unitFine.times(finableMonths.length),
  };
}

export interface OpeningDuePlan {
  bsYear: number;
  bsMonth: number;
  monthStart: Date;
  graceEnd: Date;
  amount: Decimal;
  paidAmount: Decimal;
  status: 'PENDING' | 'PARTIAL' | 'PAID';
}

export interface OpeningFinePlan {
  dueBsYear: number;
  dueBsMonth: number;
  amount: Decimal;
  postedOn: Date;
}

/**
 * Build opening contribution dues and contribution fines for an existing member,
 * strictly bounded by their join date and eligible months.
 */
export function buildOpeningContributionDuesAndFines(params: {
  joinBsYear: number;
  joinBsMonth: number;
  upToYear: number;
  upToMonth: number;
  monthlyAmount: Decimal | string | number;
  accumulatedAmount: Decimal | string | number;
  dueAmount: Decimal | string | number;
  fineAmountTotal: Decimal | string | number;
  graceDay?: number;
  today: Date;
  unitFineAmount?: Decimal | string | number;
}): {
  capacity: MemberContributionCapacity;
  dues: OpeningDuePlan[];
  fines: OpeningFinePlan[];
} {
  const graceDay = params.graceDay ?? 10;
  const monthly = new Decimal(params.monthlyAmount.toString());
  const acc = Decimal.max(0, new Decimal(params.accumulatedAmount.toString()));
  const due = Decimal.max(0, new Decimal(params.dueAmount.toString()));
  const fineTotal = Decimal.max(0, new Decimal(params.fineAmountTotal.toString()));
  const unitFine = new Decimal((params.unitFineAmount ?? 200).toString());

  if (monthly.lte(0)) {
    throw new Error('Monthly installment amount must be positive.');
  }

  const capacity = calculateMemberContributionCapacity({
    joinBsYear: params.joinBsYear,
    joinBsMonth: params.joinBsMonth,
    upToYear: params.upToYear,
    upToMonth: params.upToMonth,
    monthlyAmount: monthly,
    graceDay,
    today: params.today,
    unitFineAmount: unitFine,
  });

  const totalEntered = acc.plus(due);
  if (totalEntered.gt(capacity.maxContributionAmount)) {
    const joinLabel = `${bsMonthName(params.joinBsMonth)} ${params.joinBsYear} BS`;
    throw new Error(
      `Total monthly contribution (NPR ${totalEntered.toFixed(2)}) exceeds the maximum ${capacity.eligibleMonthsCount} eligible month(s) since join date ${joinLabel} (max NPR ${capacity.maxContributionAmount.toFixed(2)}).`
    );
  }

  if (fineTotal.gt(capacity.maxFineAmount)) {
    const joinLabel = `${bsMonthName(params.joinBsMonth)} ${params.joinBsYear} BS`;
    throw new Error(
      `Monthly levy fine (NPR ${fineTotal.toFixed(2)}) exceeds the maximum ${capacity.maxFineCount} overdue month(s) past grace period since ${joinLabel} (max NPR ${capacity.maxFineAmount.toFixed(2)}).`
    );
  }

  // Map unpaid dues to the most recent eligible months (working backwards from upToMonth),
  // and paid accumulated amounts to the months immediately preceding them, never before join date.
  const dues: OpeningDuePlan[] = [];
  let dueRemaining = due;
  let accRemaining = acc;

  for (let i = capacity.eligibleMonths.length - 1; i >= 0; i--) {
    const slot = capacity.eligibleMonths[i]!;
    if (dueRemaining.gt(0)) {
      const mDue = Decimal.min(dueRemaining, monthly);
      dueRemaining = dueRemaining.minus(mDue);
      const paid = monthly.minus(mDue);
      dues.push({
        bsYear: slot.bsYear,
        bsMonth: slot.bsMonth,
        monthStart: slot.monthStart,
        graceEnd: slot.graceEnd,
        amount: monthly,
        paidAmount: paid,
        status: paid.gt(0) ? 'PARTIAL' : 'PENDING',
      });
    } else if (accRemaining.gt(0)) {
      const mAcc = Decimal.min(accRemaining, monthly);
      accRemaining = accRemaining.minus(mAcc);
      dues.push({
        bsYear: slot.bsYear,
        bsMonth: slot.bsMonth,
        monthStart: slot.monthStart,
        graceEnd: slot.graceEnd,
        amount: monthly,
        paidAmount: mAcc,
        status: mAcc.gte(monthly) ? 'PAID' : 'PARTIAL',
      });
    }
  }

  // Sort chronologically (oldest first)
  dues.sort((a, b) => (a.bsYear !== b.bsYear ? a.bsYear - b.bsYear : a.bsMonth - b.bsMonth));

  // Map fines to eligible overdue months (oldest unpaid/partial past-grace dues first, then oldest past-grace months)
  const fines: OpeningFinePlan[] = [];
  if (fineTotal.gt(0)) {
    const dueByKey = new Map(dues.map((d) => [`${d.bsYear}_${d.bsMonth}`, d]));
    const finableSorted = [...capacity.finableMonths].sort((a, b) => {
      const da = dueByKey.get(`${a.bsYear}_${a.bsMonth}`);
      const db = dueByKey.get(`${b.bsYear}_${b.bsMonth}`);
      const aUnpaid = da && da.status !== 'PAID' ? 0 : 1;
      const bUnpaid = db && db.status !== 'PAID' ? 0 : 1;
      if (aUnpaid !== bUnpaid) return aUnpaid - bUnpaid;
      return a.bsYear !== b.bsYear ? a.bsYear - b.bsYear : a.bsMonth - b.bsMonth;
    });

    let fineRemaining = fineTotal;
    for (const slot of finableSorted) {
      if (fineRemaining.lte(0)) break;
      const chunk = Decimal.min(fineRemaining, unitFine);
      fineRemaining = fineRemaining.minus(chunk);
      const postedOn = new Date(slot.graceEnd);
      postedOn.setUTCDate(postedOn.getUTCDate() + 1);
      fines.push({
        dueBsYear: slot.bsYear,
        dueBsMonth: slot.bsMonth,
        amount: chunk,
        postedOn,
      });
    }
  }

  return { capacity, dues, fines };
}
