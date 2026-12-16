import { prisma } from '@/server/db';
import { allocateMemberPayment, PaymentType } from '@/server/engines/paymentAllocation';
import { syncAllFinancials } from './syncService';
import { postJournal, reverseJournal, JournalLineInput } from './ledgerService';
import { getSetting } from '@/server/settings';
import Decimal from 'decimal.js';
import { PaymentKind, PaymentStatus, Role, AllocTarget, Prisma } from '@prisma/client';

export interface RecordPaymentParams {
  memberId: string;
  kind?: PaymentKind;
  paymentType?: PaymentType;
  loanId?: string;
  amount: Decimal | string | number;
  method: string;
  paymentDate: Date;
  receiptNo: string;
  idempotencyKey: string;
  note?: string;
  user: { id: string; role: Role };
}

/**
 * Record a payment (Automatic or specific Payment Type).
 * Handles idempotency, Maker-Checker rules, allocations, and double-entry posting.
 */
export async function recordPayment(params: RecordPaymentParams) {
  // 1. Idempotency check: if existing with same key, return it
  const existing = await prisma.payment.findUnique({
    where: { idempotencyKey: params.idempotencyKey },
    include: { allocations: true },
  });
  if (existing) {
    return existing;
  }

  const amount = new Decimal(params.amount.toString()).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (amount.lte(0)) {
    throw new Error('Payment amount must be greater than zero.');
  }

  // Derive paymentType and PaymentKind
  const paymentType: PaymentType = params.paymentType || (params.kind === PaymentKind.LOAN ? 'LOAN_PRINCIPAL' : 'MONTHLY_LEVY_CONTRIBUTION');
  const kind: PaymentKind = (
    paymentType === 'LOAN_INTEREST' ||
    paymentType === 'LOAN_FINE' ||
    paymentType === 'LOAN_PRINCIPAL' ||
    (paymentType === 'AUTOMATIC' && Boolean(params.loanId))
  ) ? PaymentKind.LOAN : PaymentKind.CONTRIBUTION;

  // 2. Maker-checker check: if user is HELPER and setting is enabled
  const helperNeedsApproval = Boolean(await getSetting('helperPaymentsNeedApproval'));
  const isHelper = params.user.role === Role.HELPER;
  const status: PaymentStatus = isHelper && helperNeedsApproval
    ? PaymentStatus.PENDING_APPROVAL
    : PaymentStatus.POSTED;

  // Auto-sync financials so 2083 dues and live daily loan interest periods exist to receive allocation
  await syncAllFinancials();

  // 3. Process inside a transaction with 30s timeout to prevent transaction expiration on remote DB
  return prisma.$transaction(
    async (tx) => {
      // If pending approval, we only save the payment record without applying allocations or journal
      if (status === PaymentStatus.PENDING_APPROVAL) {
        return tx.payment.create({
          data: {
            receiptNo: params.receiptNo,
            memberId: params.memberId,
            kind,
            loanId: params.loanId,
            amount,
            method: params.method,
            paymentDate: params.paymentDate,
            status: PaymentStatus.PENDING_APPROVAL,
            idempotencyKey: params.idempotencyKey,
            note: params.note ? `[${paymentType}] ${params.note}` : `[${paymentType}]`,
            enteredById: params.user.id,
          },
        });
      }

      // Otherwise, apply immediately
      return applyPaymentToLedger(tx, {
        receiptNo: params.receiptNo,
        memberId: params.memberId,
        kind,
        paymentType,
        loanId: params.loanId,
        amount,
        method: params.method,
        paymentDate: params.paymentDate,
        idempotencyKey: params.idempotencyKey,
        note: params.note,
        enteredById: params.user.id,
        approvedById: params.user.id,
      });
    },
    {
      maxWait: 10000,
      timeout: 30000,
    }
  );
}

/**
 * Approve a pending Helper payment (Admin or Treasurer only).
 */
export async function approvePayment(paymentId: string, approver: { id: string; role: Role }) {
  if (approver.role === Role.HELPER) {
    throw new Error('Helper cannot approve payments.');
  }

  return prisma.$transaction(
    async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
      });

      if (!payment) {
        throw new Error(`Payment ${paymentId} not found.`);
      }
      if (payment.status !== PaymentStatus.PENDING_APPROVAL) {
        throw new Error(`Payment is already ${payment.status}.`);
      }

      // Parse paymentType from note if available
      let paymentType: PaymentType = 'AUTOMATIC';
      if (payment.note?.includes('[MONTHLY_LEVY_CONTRIBUTION]')) paymentType = 'MONTHLY_LEVY_CONTRIBUTION';
      else if (payment.note?.includes('[MONTHLY_LEVY_FINE]')) paymentType = 'MONTHLY_LEVY_FINE';
      else if (payment.note?.includes('[LOAN_INTEREST]')) paymentType = 'LOAN_INTEREST';
      else if (payment.note?.includes('[LOAN_FINE]')) paymentType = 'LOAN_FINE';
      else if (payment.note?.includes('[LOAN_PRINCIPAL]')) paymentType = 'LOAN_PRINCIPAL';
      else if (payment.kind === PaymentKind.CONTRIBUTION) paymentType = 'MONTHLY_LEVY_CONTRIBUTION';
      else if (payment.kind === PaymentKind.LOAN) paymentType = 'LOAN_PRINCIPAL';

      // Apply the payment now
      return applyPaymentToLedger(tx, {
        receiptNo: payment.receiptNo,
        memberId: payment.memberId,
        kind: payment.kind,
        paymentType,
        loanId: payment.loanId ?? undefined,
        amount: new Decimal(payment.amount.toString()),
        method: payment.method,
        paymentDate: payment.paymentDate,
        idempotencyKey: payment.idempotencyKey,
        note: payment.note ?? undefined,
        enteredById: payment.enteredById,
        approvedById: approver.id,
        existingPaymentId: payment.id,
      });
    },
    {
      maxWait: 10000,
      timeout: 30000,
    }
  );
}

/**
 * Internal worker to apply payment, allocations, update records, and post double-entry journal.
 * All DB writes are batched into parallel groups to minimise round-trips and avoid transaction timeout.
 */
async function applyPaymentToLedger(
  tx: Prisma.TransactionClient,
  opts: {
    receiptNo: string;
    memberId: string;
    kind: PaymentKind;
    paymentType?: PaymentType;
    loanId?: string;
    amount: Decimal;
    method: string;
    paymentDate: Date;
    idempotencyKey: string;
    note?: string;
    enteredById: string;
    approvedById?: string;
    existingPaymentId?: string;
  }
) {
  const { memberId, amount, paymentDate } = opts;
  const paymentType: PaymentType = opts.paymentType || (opts.kind === PaymentKind.LOAN ? 'LOAN_PRINCIPAL' : 'MONTHLY_LEVY_CONTRIBUTION');

  // 1. Fetch member dues, fines, and active loans in parallel to minimize latency round-trips
  const [member, dues, fines, loans] = await Promise.all([
    tx.member.findUnique({
      where: { id: memberId },
      select: { id: true, advanceBalance: true },
    }),
    tx.contributionDue.findMany({
      where: { memberId, status: { in: ['PENDING', 'PARTIAL'] } },
      orderBy: [{ bsYear: 'asc' }, { bsMonth: 'asc' }],
    }),
    tx.fine.findMany({
      where: { memberId, status: { in: ['PENDING', 'PARTIAL'] } },
      include: {
        contributionDue: {
          select: { bsYear: true, bsMonth: true },
        },
      },
      orderBy: { postedOn: 'asc' },
    }),
    tx.loan.findMany({
      where: { borrowerId: memberId, status: 'ACTIVE' },
      include: {
        periods: {
          orderBy: [{ bsYear: 'asc' }, { bsMonth: 'asc' }],
        },
      },
    }),
  ]);

  if (!member) throw new Error('Member not found');

  // 2. Perform allocation via paymentAllocation engine (pure computation, no DB)
  const allocResult = allocateMemberPayment({
    amount,
    paymentType,
    dues: dues.map((d) => ({
      id: d.id,
      bsYear: d.bsYear,
      bsMonth: d.bsMonth,
      amount: d.amount,
      paidAmount: d.paidAmount,
      status: d.status,
    })),
    fines: fines.map((f) => ({
      id: f.id,
      type: f.type,
      amount: f.amount,
      paidAmount: f.paidAmount,
      waivedAmount: f.waivedAmount,
      postedOn: f.postedOn,
      status: f.status,
      contributionDueId: f.contributionDueId,
      loanInterestPeriodId: f.loanInterestPeriodId,
      bsYear: f.contributionDue?.bsYear ?? null,
      bsMonth: f.contributionDue?.bsMonth ?? null,
    })),
    loans: loans.map((l) => ({
      id: l.id,
      loanNo: l.loanNo,
      principalOutstanding: l.principalOutstanding,
      periods: l.periods.map((p) => ({
        id: p.id,
        bsYear: p.bsYear,
        bsMonth: p.bsMonth,
        accrued: p.accrued,
        paid: p.paid,
        capitalised: p.capitalised,
      })),
    })),
    selectedLoanId: opts.loanId,
  });

  const allocationsToCreate: {
    target: AllocTarget;
    dueId?: string;
    fineId?: string;
    interestPeriodId?: string;
    loanId?: string;
    amount: Decimal;
  }[] = [];

  // 3. Collect all DB writes and execute them in batched queries (1 query per table)
  //    to minimise round-trips on the single transaction connection and avoid timeouts.
  const dueUpdates: { id: string; paidAmount: Decimal; status: 'PAID' | 'PARTIAL' }[] = [];
  const fineUpdates: { id: string; paidAmount: Decimal; status: 'PAID' | 'PARTIAL' }[] = [];
  const periodUpdates: { id: string; paid: Decimal }[] = [];
  const loanUpdates: Promise<unknown>[] = [];
  const loanEventsToCreate: {
    loanId: string;
    type: string;
    amount: Decimal;
    eventDate: Date;
    principalAfter: Decimal;
    reason: string;
  }[] = [];
  let advanceIncrement = new Decimal(0);

  for (const alloc of allocResult.allocations) {
    if (alloc.target === 'CONTRIBUTION_DUE' && alloc.dueId) {
      const d = dues.find((item) => item.id === alloc.dueId);
      if (d) {
        const newPaid = new Decimal(d.paidAmount.toString()).plus(alloc.amount);
        const newStatus = newPaid.gte(new Decimal(d.amount.toString())) ? 'PAID' : 'PARTIAL';
        dueUpdates.push({ id: alloc.dueId, paidAmount: newPaid, status: newStatus });
        allocationsToCreate.push({
          target: AllocTarget.CONTRIBUTION_DUE,
          dueId: alloc.dueId,
          amount: alloc.amount,
        });
      }
    } else if ((alloc.target === 'CONTRIBUTION_FINE' || alloc.target === 'LOAN_FINE') && alloc.fineId) {
      const f = fines.find((item) => item.id === alloc.fineId);
      if (f) {
        const newPaid = new Decimal(f.paidAmount.toString()).plus(alloc.amount);
        const newStatus = newPaid.gte(new Decimal(f.amount.toString()).minus(new Decimal(f.waivedAmount.toString()))) ? 'PAID' : 'PARTIAL';
        fineUpdates.push({ id: alloc.fineId, paidAmount: newPaid, status: newStatus });
        allocationsToCreate.push({
          target: alloc.target === 'CONTRIBUTION_FINE' ? AllocTarget.CONTRIBUTION_FINE : AllocTarget.LOAN_FINE,
          fineId: alloc.fineId,
          amount: alloc.amount,
        });
      }
    } else if (alloc.target === 'LOAN_INTEREST' && alloc.interestPeriodId) {
      let matchedPeriod = null;
      for (const l of loans) {
        const p = l.periods.find((period) => period.id === alloc.interestPeriodId);
        if (p) {
          matchedPeriod = p;
          break;
        }
      }
      if (matchedPeriod) {
        const newPaid = new Decimal(matchedPeriod.paid.toString()).plus(alloc.amount);
        periodUpdates.push({ id: alloc.interestPeriodId, paid: newPaid });
        allocationsToCreate.push({
          target: AllocTarget.LOAN_INTEREST,
          interestPeriodId: alloc.interestPeriodId,
          amount: alloc.amount,
        });
      }
    } else if (alloc.target === 'LOAN_PRINCIPAL' && alloc.loanId) {
      const loan = loans.find((l) => l.id === alloc.loanId);
      if (loan) {
        const newPrincipal = Decimal.max(0, new Decimal(loan.principalOutstanding.toString()).minus(alloc.amount));
        const isClosed = newPrincipal.isZero();
        loanUpdates.push(
          tx.loan.update({
            where: { id: alloc.loanId },
            data: {
              principalOutstanding: newPrincipal,
              status: isClosed ? 'CLOSED' : undefined,
              closedOn: isClosed ? paymentDate : undefined,
            },
          })
        );
        loanEventsToCreate.push({
          loanId: alloc.loanId,
          type: 'PRINCIPAL_REPAY',
          amount: alloc.amount,
          eventDate: paymentDate,
          principalAfter: newPrincipal,
          reason: `Repayment via receipt ${opts.receiptNo}`,
        });
        allocationsToCreate.push({
          target: AllocTarget.LOAN_PRINCIPAL,
          loanId: alloc.loanId,
          amount: alloc.amount,
        });
      }
    } else if (alloc.target === 'ADVANCE') {
      allocationsToCreate.push({
        target: AllocTarget.ADVANCE,
        amount: alloc.amount,
      });
      advanceIncrement = advanceIncrement.plus(alloc.amount);
    }
  }

  // Execute batched writes (at most 1 query per table)
  const writePromises: Promise<unknown>[] = [...loanUpdates];

  if (dueUpdates.length === 1) {
    const u = dueUpdates[0];
    writePromises.push(
      tx.contributionDue.update({
        where: { id: u.id },
        data: { paidAmount: u.paidAmount, status: u.status },
      })
    );
  } else if (dueUpdates.length > 1) {
    const values = Prisma.join(
      dueUpdates.map((u) => Prisma.sql`(${u.id}, CAST(${u.paidAmount.toFixed(2)} AS DECIMAL(14,2)), ${u.status})`)
    );
    writePromises.push(
      tx.$executeRaw`
        UPDATE "ContributionDue" AS d
        SET "paidAmount" = v."paidAmount", "status" = CAST(v."status" AS "DueStatus")
        FROM (VALUES ${values}) AS v("id", "paidAmount", "status")
        WHERE d."id" = v."id"
      `
    );
  }

  if (fineUpdates.length === 1) {
    const u = fineUpdates[0];
    writePromises.push(
      tx.fine.update({
        where: { id: u.id },
        data: { paidAmount: u.paidAmount, status: u.status },
      })
    );
  } else if (fineUpdates.length > 1) {
    const values = Prisma.join(
      fineUpdates.map((u) => Prisma.sql`(${u.id}, CAST(${u.paidAmount.toFixed(2)} AS DECIMAL(14,2)), ${u.status})`)
    );
    writePromises.push(
      tx.$executeRaw`
        UPDATE "Fine" AS f
        SET "paidAmount" = v."paidAmount", "status" = CAST(v."status" AS "FineStatus")
        FROM (VALUES ${values}) AS v("id", "paidAmount", "status")
        WHERE f."id" = v."id"
      `
    );
  }

  if (periodUpdates.length === 1) {
    const u = periodUpdates[0];
    writePromises.push(
      tx.loanInterestPeriod.update({
        where: { id: u.id },
        data: { paid: u.paid },
      })
    );
  } else if (periodUpdates.length > 1) {
    const values = Prisma.join(
      periodUpdates.map((u) => Prisma.sql`(${u.id}, CAST(${u.paid.toFixed(2)} AS DECIMAL(14,2)))`)
    );
    writePromises.push(
      tx.$executeRaw`
        UPDATE "LoanInterestPeriod" AS p
        SET "paid" = v."paid"
        FROM (VALUES ${values}) AS v("id", "paid")
        WHERE p."id" = v."id"
      `
    );
  }

  if (loanEventsToCreate.length > 0) {
    writePromises.push(tx.loanEvent.createMany({ data: loanEventsToCreate }));
  }

  if (advanceIncrement.gt(0)) {
    writePromises.push(
      tx.member.update({
        where: { id: memberId },
        data: { advanceBalance: { increment: advanceIncrement } },
      })
    );
  }

  if (writePromises.length > 0) {
    await Promise.all(writePromises);
  }

  // 4. Post Double-Entry Journal:
  // Debit 1000 Cash for amount
  // Credit 4100 Fine Income for totalLoanFine + totalLevyFine
  // Credit 4000 Loan Interest Income for totalInterest
  // Credit 1200 Loans Receivable for totalPrincipal
  // Credit 2000 Member Deposits for totalDues + totalAdvance
  const journalLines: JournalLineInput[] = [
    { accountCode: '1000', debit: amount, memberId },
  ];

  const totalFines = allocResult.totalLoanFine.plus(allocResult.totalLevyFine);
  if (totalFines.gt(0)) {
    journalLines.push({ accountCode: '4100', credit: totalFines, memberId });
  }

  if (allocResult.totalInterest.gt(0)) {
    journalLines.push({ accountCode: '4000', credit: allocResult.totalInterest, memberId });
  }

  if (allocResult.totalPrincipal.gt(0)) {
    journalLines.push({ accountCode: '1200', credit: allocResult.totalPrincipal, memberId });
  }

  const totalDeposits = allocResult.totalDues.plus(allocResult.totalAdvance);
  if (totalDeposits.gt(0)) {
    journalLines.push({ accountCode: '2000', credit: totalDeposits, memberId });
  }

  const journal = await postJournal(
    {
      date: paymentDate,
      description: `Payment [${paymentType}] - Receipt ${opts.receiptNo}`,
      refType: 'PAYMENT',
      createdById: opts.enteredById,
      lines: journalLines,
    },
    tx
  );

  const formattedNote = opts.note ? `[${paymentType}] ${opts.note}` : `[${paymentType}]`;

  // 5. Create or update Payment record
  if (opts.existingPaymentId) {
    return tx.payment.update({
      where: { id: opts.existingPaymentId },
      data: {
        status: PaymentStatus.POSTED,
        approvedById: opts.approvedById,
        journalId: journal.id,
        note: formattedNote,
        allocations: {
          create: allocationsToCreate,
        },
      },
      include: { allocations: true },
    });
  } else {
    return tx.payment.create({
      data: {
        receiptNo: opts.receiptNo,
        memberId: opts.memberId,
        kind: opts.kind,
        loanId: opts.loanId,
        amount,
        method: opts.method,
        paymentDate: opts.paymentDate,
        status: PaymentStatus.POSTED,
        idempotencyKey: opts.idempotencyKey,
        note: formattedNote,
        enteredById: opts.enteredById,
        approvedById: opts.approvedById,
        journalId: journal.id,
        allocations: {
          create: allocationsToCreate,
        },
      },
      include: { allocations: true },
    });
  }
}

/**
 * Revert / void a posted or pending payment (Admin or Treasurer only).
 * Reverses all allocations (dues, fines, loan interest, loan principal, advance balance),
 * posts an equal-and-opposite reversal journal if posted, and marks the payment VOIDED.
 */
export async function voidPayment(params: {
  paymentId: string;
  reason: string;
  user: { id: string; role: Role };
}) {
  if (params.user.role === Role.HELPER) {
    throw new Error('Helper cannot revert payments.');
  }

  const trimmedReason = params.reason.trim();
  if (!trimmedReason) {
    throw new Error('A reason is required to revert a payment.');
  }

  return prisma.$transaction(
    async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: params.paymentId },
        include: { allocations: true },
      });

      if (!payment) {
        throw new Error(`Payment ${params.paymentId} not found.`);
      }
      if (payment.status === PaymentStatus.VOIDED) {
        throw new Error('Payment is already voided.');
      }

      if (payment.status === PaymentStatus.POSTED) {
        const dueIds = Array.from(
          new Set(
            payment.allocations
              .filter((a) => a.target === AllocTarget.CONTRIBUTION_DUE && a.dueId)
              .map((a) => a.dueId!)
          )
        );
        const fineIds = Array.from(
          new Set(
            payment.allocations
              .filter(
                (a) =>
                  (a.target === AllocTarget.CONTRIBUTION_FINE || a.target === AllocTarget.LOAN_FINE) &&
                  a.fineId
              )
              .map((a) => a.fineId!)
          )
        );
        const periodIds = Array.from(
          new Set(
            payment.allocations
              .filter((a) => a.target === AllocTarget.LOAN_INTEREST && a.interestPeriodId)
              .map((a) => a.interestPeriodId!)
          )
        );
        const loanIds = Array.from(
          new Set(
            payment.allocations
              .filter((a) => a.target === AllocTarget.LOAN_PRINCIPAL && a.loanId)
              .map((a) => a.loanId!)
          )
        );
        const advanceDecrement = payment.allocations
          .filter((a) => a.target === AllocTarget.ADVANCE)
          .reduce((sum, a) => sum.plus(new Decimal(a.amount.toString())), new Decimal(0));

        // Batch all reads into a single parallel round-trip
        const [dues, fines, periods, loans, member, existingReversal] = await Promise.all([
          dueIds.length > 0
            ? tx.contributionDue.findMany({ where: { id: { in: dueIds } } })
            : Promise.resolve([]),
          fineIds.length > 0
            ? tx.fine.findMany({ where: { id: { in: fineIds } } })
            : Promise.resolve([]),
          periodIds.length > 0
            ? tx.loanInterestPeriod.findMany({ where: { id: { in: periodIds } } })
            : Promise.resolve([]),
          loanIds.length > 0
            ? tx.loan.findMany({ where: { id: { in: loanIds } } })
            : Promise.resolve([]),
          advanceDecrement.gt(0)
            ? tx.member.findUnique({
                where: { id: payment.memberId },
                select: { advanceBalance: true },
              })
            : Promise.resolve(null),
          payment.journalId
            ? tx.journal.findUnique({ where: { reversesId: payment.journalId } })
            : Promise.resolve(null),
        ]);

        if (advanceDecrement.gt(0)) {
          if (!member) throw new Error('Member not found.');
          const currentAdv = new Decimal(member.advanceBalance.toString());
          if (currentAdv.lt(advanceDecrement)) {
            throw new Error(
              `Cannot revert payment: member advance balance (${currentAdv.toFixed(2)}) is less than the advance credited by this payment (${advanceDecrement.toFixed(2)}).`
            );
          }
        }

        // Aggregate amounts per target ID in memory
        const dueAllocSum = new Map<string, Decimal>();
        const fineAllocSum = new Map<string, Decimal>();
        const periodAllocSum = new Map<string, Decimal>();
        const loanAllocSum = new Map<string, Decimal>();

        for (const alloc of payment.allocations) {
          const amt = new Decimal(alloc.amount.toString());
          if (alloc.target === AllocTarget.CONTRIBUTION_DUE && alloc.dueId) {
            dueAllocSum.set(alloc.dueId, (dueAllocSum.get(alloc.dueId) ?? new Decimal(0)).plus(amt));
          } else if (
            (alloc.target === AllocTarget.CONTRIBUTION_FINE || alloc.target === AllocTarget.LOAN_FINE) &&
            alloc.fineId
          ) {
            fineAllocSum.set(alloc.fineId, (fineAllocSum.get(alloc.fineId) ?? new Decimal(0)).plus(amt));
          } else if (alloc.target === AllocTarget.LOAN_INTEREST && alloc.interestPeriodId) {
            periodAllocSum.set(
              alloc.interestPeriodId,
              (periodAllocSum.get(alloc.interestPeriodId) ?? new Decimal(0)).plus(amt)
            );
          } else if (alloc.target === AllocTarget.LOAN_PRINCIPAL && alloc.loanId) {
            loanAllocSum.set(alloc.loanId, (loanAllocSum.get(alloc.loanId) ?? new Decimal(0)).plus(amt));
          }
        }

        const dueUpdates: { id: string; paidAmount: Decimal; status: 'PAID' | 'PARTIAL' | 'PENDING' }[] = [];
        for (const due of dues) {
          const dec = dueAllocSum.get(due.id) ?? new Decimal(0);
          if (dec.lte(0)) continue;
          const newPaid = Decimal.max(0, new Decimal(due.paidAmount.toString()).minus(dec));
          const dueAmt = new Decimal(due.amount.toString());
          const newStatus = newPaid.gte(dueAmt)
            ? 'PAID'
            : newPaid.gt(0)
            ? 'PARTIAL'
            : 'PENDING';
          dueUpdates.push({ id: due.id, paidAmount: newPaid, status: newStatus });
        }

        const fineUpdates: {
          id: string;
          paidAmount: Decimal;
          status: 'PAID' | 'WAIVED' | 'PARTIAL' | 'PENDING';
        }[] = [];
        for (const fine of fines) {
          const dec = fineAllocSum.get(fine.id) ?? new Decimal(0);
          if (dec.lte(0)) continue;
          const newPaid = Decimal.max(0, new Decimal(fine.paidAmount.toString()).minus(dec));
          const fAmt = new Decimal(fine.amount.toString());
          const fWaived = new Decimal(fine.waivedAmount.toString());
          const collectible = Decimal.max(0, fAmt.minus(fWaived));
          const newStatus = fWaived.gte(fAmt)
            ? 'WAIVED'
            : collectible.gt(0) && newPaid.gte(collectible)
            ? 'PAID'
            : newPaid.gt(0) || fWaived.gt(0)
            ? 'PARTIAL'
            : 'PENDING';
          fineUpdates.push({ id: fine.id, paidAmount: newPaid, status: newStatus });
        }

        const periodUpdates: { id: string; paid: Decimal }[] = [];
        for (const period of periods) {
          const dec = periodAllocSum.get(period.id) ?? new Decimal(0);
          if (dec.lte(0)) continue;
          const newPaid = Decimal.max(0, new Decimal(period.paid.toString()).minus(dec));
          periodUpdates.push({ id: period.id, paid: newPaid });
        }

        const writePromises: Promise<unknown>[] = [];

        if (dueUpdates.length === 1) {
          const u = dueUpdates[0];
          writePromises.push(
            tx.contributionDue.update({
              where: { id: u.id },
              data: { paidAmount: u.paidAmount, status: u.status },
            })
          );
        } else if (dueUpdates.length > 1) {
          const values = Prisma.join(
            dueUpdates.map((u) => Prisma.sql`(${u.id}, CAST(${u.paidAmount.toFixed(2)} AS DECIMAL(14,2)), ${u.status})`)
          );
          writePromises.push(
            tx.$executeRaw`
              UPDATE "ContributionDue" AS d
              SET "paidAmount" = v."paidAmount", "status" = CAST(v."status" AS "DueStatus")
              FROM (VALUES ${values}) AS v("id", "paidAmount", "status")
              WHERE d."id" = v."id"
            `
          );
        }

        if (fineUpdates.length === 1) {
          const u = fineUpdates[0];
          writePromises.push(
            tx.fine.update({
              where: { id: u.id },
              data: { paidAmount: u.paidAmount, status: u.status },
            })
          );
        } else if (fineUpdates.length > 1) {
          const values = Prisma.join(
            fineUpdates.map((u) => Prisma.sql`(${u.id}, CAST(${u.paidAmount.toFixed(2)} AS DECIMAL(14,2)), ${u.status})`)
          );
          writePromises.push(
            tx.$executeRaw`
              UPDATE "Fine" AS f
              SET "paidAmount" = v."paidAmount", "status" = CAST(v."status" AS "FineStatus")
              FROM (VALUES ${values}) AS v("id", "paidAmount", "status")
              WHERE f."id" = v."id"
            `
          );
        }

        if (periodUpdates.length === 1) {
          const u = periodUpdates[0];
          writePromises.push(
            tx.loanInterestPeriod.update({
              where: { id: u.id },
              data: { paid: u.paid },
            })
          );
        } else if (periodUpdates.length > 1) {
          const values = Prisma.join(
            periodUpdates.map((u) => Prisma.sql`(${u.id}, CAST(${u.paid.toFixed(2)} AS DECIMAL(14,2)))`)
          );
          writePromises.push(
            tx.$executeRaw`
              UPDATE "LoanInterestPeriod" AS p
              SET "paid" = v."paid"
              FROM (VALUES ${values}) AS v("id", "paid")
              WHERE p."id" = v."id"
            `
          );
        }

        const loanEventsToCreate: {
          loanId: string;
          type: string;
          amount: Decimal;
          eventDate: Date;
          principalAfter: Decimal;
          reason: string;
        }[] = [];

        for (const loan of loans) {
          const inc = loanAllocSum.get(loan.id) ?? new Decimal(0);
          if (inc.lte(0)) continue;
          const newPrincipal = new Decimal(loan.principalOutstanding.toString()).plus(inc);
          const reopen = loan.status === 'CLOSED' && newPrincipal.gt(0);
          writePromises.push(
            tx.loan.update({
              where: { id: loan.id },
              data: {
                principalOutstanding: newPrincipal,
                status: reopen ? 'ACTIVE' : undefined,
                closedOn: reopen ? null : undefined,
              },
            })
          );
          loanEventsToCreate.push({
            loanId: loan.id,
            type: 'PRINCIPAL_REVERSAL',
            amount: inc,
            eventDate: new Date(),
            principalAfter: newPrincipal,
            reason: `Reverted receipt ${payment.receiptNo}: ${trimmedReason}`,
          });
        }

        if (loanEventsToCreate.length > 0) {
          writePromises.push(tx.loanEvent.createMany({ data: loanEventsToCreate }));
        }

        if (advanceDecrement.gt(0)) {
          writePromises.push(
            tx.member.update({
              where: { id: payment.memberId },
              data: { advanceBalance: { decrement: advanceDecrement } },
            })
          );
        }

        if (writePromises.length > 0) {
          await Promise.all(writePromises);
        }

        if (payment.journalId && !existingReversal) {
          await reverseJournal(
            payment.journalId,
            `Payment ${payment.receiptNo} reverted: ${trimmedReason}`,
            params.user.id,
            tx
          );
        }
      }

      return tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PaymentStatus.VOIDED,
          voidedById: params.user.id,
          voidReason: trimmedReason,
        },
      });
    },
    {
      maxWait: 10000,
      timeout: 30000,
    }
  );
}
