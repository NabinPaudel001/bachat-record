'use server';

import { createMember } from '@/server/services/memberService';
import { generateNextLoanNo } from '@/server/services/loanService';
import { requireRole } from '@/server/auth/rbac';
import { auditLog } from '@/server/audit';
import { revalidatePath } from 'next/cache';
import { Role, DueStatus, LoanStatus, FineStatus, FineType } from '@prisma/client';
import { prisma } from '@/server/db';
import { bsFromAd, adFromBs, graceEndOf, bsMonthRange } from '@/server/engines/bs';
import Decimal from 'decimal.js';
import { z } from 'zod';

const AddMemberSchema = z.object({
  fullName: z.string().min(2, 'Name is required'),
  phone: z.string().min(5, 'Valid phone is required'),
  altPhone: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  permanentAddress: z.string().min(2, 'Address is required'),
  currentAddress: z.string().optional(),
  idNumber: z.string().optional(),
  joinDate: z.string(),
  monthlyAmount: z.string().refine((val) => Number(val) > 0, 'Must be positive'),
  nomineeName: z.string().optional(),
  nomineeRelation: z.string().optional(),
  nomineePhone: z.string().optional(),
});

export async function addMemberAction(formData: FormData) {
  const user = await requireRole(Role.ADMIN, Role.TREASURER, Role.HELPER);

  const raw = {
    fullName: formData.get('fullName') as string,
    phone: formData.get('phone') as string,
    altPhone: (formData.get('altPhone') as string) || undefined,
    email: (formData.get('email') as string) || undefined,
    permanentAddress: formData.get('permanentAddress') as string,
    currentAddress: (formData.get('currentAddress') as string) || undefined,
    idNumber: (formData.get('idNumber') as string) || undefined,
    joinDate: formData.get('joinDate') as string,
    monthlyAmount: formData.get('monthlyAmount') as string,
    nomineeName: (formData.get('nomineeName') as string) || undefined,
    nomineeRelation: (formData.get('nomineeRelation') as string) || undefined,
    nomineePhone: (formData.get('nomineePhone') as string) || undefined,
  };

  const parsed = AddMemberSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || 'Invalid input data' };
  }

  const joinDate = new Date(parsed.data.joinDate);

  const newMember = await createMember({
    fullName: parsed.data.fullName,
    phone: parsed.data.phone,
    altPhone: parsed.data.altPhone,
    email: parsed.data.email || null,
    permanentAddress: parsed.data.permanentAddress,
    currentAddress: parsed.data.currentAddress || null,
    idNumber: parsed.data.idNumber || null,
    joinDate,
    monthlyAmount: parsed.data.monthlyAmount,
    nomineeName: parsed.data.nomineeName || null,
    nomineeRelation: parsed.data.nomineeRelation || null,
    nomineePhone: parsed.data.nomineePhone || null,
    memberClass: 'D', // Auto recorded as D class for new members
  });

  await auditLog({
    userId: user.id,
    action: 'CREATE_MEMBER',
    entity: 'Member',
    entityId: newMember.id,
    after: { memberNo: newMember.memberNo, fullName: newMember.fullName },
  });

  revalidatePath('/members');
  return { success: true, memberId: newMember.id };
}

// ── Add Existing Member (with historical data) ──

export interface AddExistingMemberInput {
  fullName: string;
  phone: string;
  altPhone?: string;
  email?: string;
  permanentAddress: string;
  currentAddress?: string;
  idNumber?: string;
  dob?: string;
  joinDate: string;
  monthlyAmount: string | number;
  bankDetails?: string;
  notes?: string;
  nomineeName?: string;
  nomineeRelation?: string;
  nomineePhone?: string;
  nomineeId?: string;

  // Class selection (A, B, or C)
  memberClass?: 'A' | 'B' | 'C' | string;

  // 7 Existing Financial Records
  monthlyLevyAccumulated?: number | string;
  monthlyLevyDue?: number | string;
  monthlyLevyFine?: number | string;
  loanAmountRemaining?: number | string;
  loanInterestRemaining?: number | string;
  loanInterestFine?: number | string;
  advanceBalance?: number | string;

  // Legacy arrays for backward compatibility
  contributions?: Array<{
    bsYear: number;
    bsMonth: number;
    amount: number;
    paidAmount: number;
    status: 'PAID' | 'PENDING' | 'PARTIAL';
  }>;
  loans?: Array<{
    loanNo?: string;
    amount: number;
    disbursedOn?: string;
    purpose?: string;
    status: 'ACTIVE' | 'CLOSED';
    principalOutstanding?: number;
    guarantorCodes?: string[];
  }>;
  fines?: Array<{
    type: 'CONTRIBUTION' | 'LOAN_INTEREST';
    amount: number;
    paidAmount: number;
    status: 'PENDING' | 'PARTIAL' | 'PAID' | 'WAIVED';
    postedOn: string;
  }>;
}

export async function addExistingMemberAction(data: AddExistingMemberInput) {
  const user = await requireRole(Role.ADMIN);

  try {
    const joinDate = new Date(data.joinDate);
    const advanceBalance = new Decimal(data.advanceBalance?.toString() || '0');
    const chosenClass = (data.memberClass || 'A').toString().trim();

    // Create member first (outside transaction to get memberNo)
    const member = await createMember({
      fullName: data.fullName,
      phone: data.phone,
      altPhone: data.altPhone || null,
      email: data.email || null,
      permanentAddress: data.permanentAddress,
      currentAddress: data.currentAddress || null,
      idNumber: data.idNumber || null,
      dob: data.dob ? new Date(data.dob) : null,
      joinDate,
      monthlyAmount: data.monthlyAmount,
      advanceBalance,
      memberClass: chosenClass,
      bankDetails: data.bankDetails || null,
      notes: data.notes || null,
      nomineeName: data.nomineeName || null,
      nomineeRelation: data.nomineeRelation || null,
      nomineePhone: data.nomineePhone || null,
      nomineeId: data.nomineeId || null,
    });

    // Create historical records in a batched transaction with 30s timeout
    await prisma.$transaction(
      async (tx) => {
        // 1. Batch ContributionDue records
        const duesToCreate: {
          memberId: string;
          bsYear: number;
          bsMonth: number;
          amount: Decimal;
          paidAmount: Decimal;
          status: DueStatus;
          monthStart: Date;
          graceEnd: Date;
        }[] = [];

        if (data.contributions && data.contributions.length > 0) {
          for (const c of data.contributions) {
            duesToCreate.push({
              memberId: member.id,
              bsYear: c.bsYear,
              bsMonth: c.bsMonth,
              amount: new Decimal(c.amount),
              paidAmount: new Decimal(c.paidAmount),
              status: c.status as DueStatus,
              monthStart: adFromBs(c.bsYear, c.bsMonth, 1),
              graceEnd: graceEndOf(c.bsYear, c.bsMonth, 15),
            });
          }
        } else {
          // Generate dues from Monthly Levy Accumulated and Monthly Levy Due amounts
          const monthlyAmt = Math.max(1, Number(data.monthlyAmount) || 1000);
          let dueRemaining = Math.max(0, Number(data.monthlyLevyDue) || 0);
          let accRemaining = Math.max(0, Number(data.monthlyLevyAccumulated) || 0);

          const curBs = bsFromAd(new Date());
          let curYear = curBs.year;
          let curMonth = curBs.month;

          // Create unpaid due months working backwards from current month
          while (dueRemaining > 0) {
            const mDue = Math.min(dueRemaining, monthlyAmt);
            dueRemaining -= mDue;
            const isPartial = mDue < monthlyAmt;
            duesToCreate.push({
              memberId: member.id,
              bsYear: curYear,
              bsMonth: curMonth,
              amount: new Decimal(monthlyAmt),
              paidAmount: new Decimal(isPartial ? monthlyAmt - mDue : 0),
              status: isPartial ? DueStatus.PARTIAL : DueStatus.PENDING,
              monthStart: adFromBs(curYear, curMonth, 1),
              graceEnd: graceEndOf(curYear, curMonth, 15),
            });
            curMonth--;
            if (curMonth < 1) {
              curMonth = 12;
              curYear--;
            }
          }

          // Create accumulated (paid) months continuing backwards
          while (accRemaining > 0) {
            const mAcc = Math.min(accRemaining, monthlyAmt);
            accRemaining -= mAcc;
            const isPartial = mAcc < monthlyAmt;
            duesToCreate.push({
              memberId: member.id,
              bsYear: curYear,
              bsMonth: curMonth,
              amount: new Decimal(monthlyAmt),
              paidAmount: new Decimal(mAcc),
              status: isPartial ? DueStatus.PARTIAL : DueStatus.PAID,
              monthStart: adFromBs(curYear, curMonth, 1),
              graceEnd: graceEndOf(curYear, curMonth, 15),
            });
            curMonth--;
            if (curMonth < 1) {
              curMonth = 12;
              curYear--;
            }
          }
        }

        if (duesToCreate.length > 0) {
          await tx.contributionDue.createMany({
            data: duesToCreate,
            skipDuplicates: true,
          });
        }

        // 2. Create Loan records
        if (data.loans && data.loans.length > 0) {
          // Pre-fetch all guarantor member IDs in a single query
          const allCodes = Array.from(
            new Set(
              data.loans
                .filter((l) => l.status === 'ACTIVE' && l.guarantorCodes?.length)
                .flatMap((l) => l.guarantorCodes!.map((c) => c.trim()))
                .filter(Boolean)
            )
          );
          const guarantors = allCodes.length > 0
            ? await tx.member.findMany({
                where: { memberNo: { in: allCodes } },
                select: { id: true, memberNo: true },
              })
            : [];
          const guarantorByCode = new Map(guarantors.map((g) => [g.memberNo, g.id]));

          let loanCounter = 1;
          for (const l of data.loans) {
            const loanNo = l.loanNo || `HIST-${String(loanCounter++).padStart(3, '0')}`;
            const guarantorIds =
              l.status === 'ACTIVE' && l.guarantorCodes
                ? l.guarantorCodes
                    .map((c) => guarantorByCode.get(c.trim()))
                    .filter((id): id is string => Boolean(id))
                : [];

            await tx.loan.create({
              data: {
                borrowerId: member.id,
                loanNo,
                amount: new Decimal(l.amount),
                principalOutstanding: new Decimal(l.principalOutstanding ?? (l.status === 'CLOSED' ? 0 : l.amount)),
                status: l.status as LoanStatus,
                disbursedOn: l.disbursedOn ? new Date(l.disbursedOn) : joinDate,
                purpose: l.purpose || 'Historical import',
                rateAtStart: new Decimal(12),
                ...(guarantorIds.length > 0
                  ? {
                      guarantors: {
                        create: guarantorIds.map((gId) => ({ memberId: gId })),
                      },
                    }
                  : {}),
              },
            });
          }
        } else {
          const principal = Math.max(0, Number(data.loanAmountRemaining) || 0);
          const interest = Math.max(0, Number(data.loanInterestRemaining) || 0);

          if (principal > 0 || interest > 0) {
            const loanNo = await generateNextLoanNo(tx);
            const curBs = bsFromAd(new Date());
            const periodRange = bsMonthRange(curBs.year, curBs.month);
            const graceEnd = graceEndOf(curBs.year, curBs.month, 10);

            await tx.loan.create({
              data: {
                borrowerId: member.id,
                loanNo,
                amount: new Decimal(principal > 0 ? principal : 0),
                principalOutstanding: new Decimal(principal > 0 ? principal : 0),
                status: LoanStatus.ACTIVE,
                disbursedOn: joinDate,
                purpose: 'Existing Member Loan',
                rateAtStart: new Decimal(12),
                ...(interest > 0
                  ? {
                      periods: {
                        create: {
                          bsYear: curBs.year,
                          bsMonth: curBs.month,
                          periodStart: periodRange.start,
                          periodEnd: periodRange.end,
                          graceEnd,
                          accrued: new Decimal(interest),
                          paid: new Decimal(0),
                          capitalised: new Decimal(0),
                          finalised: false,
                        },
                      },
                    }
                  : {}),
              },
            });
          }
        }

        // 3. Batch Fine records
        const finesToCreate: {
          memberId: string;
          type: FineType;
          amount: Decimal;
          paidAmount: Decimal;
          waivedAmount: Decimal;
          status: FineStatus;
          postedOn: Date;
        }[] = [];

        if (data.fines && data.fines.length > 0) {
          for (const f of data.fines) {
            finesToCreate.push({
              memberId: member.id,
              type: f.type as FineType,
              amount: new Decimal(f.amount),
              paidAmount: new Decimal(f.paidAmount),
              waivedAmount: new Decimal(0),
              status: f.status as FineStatus,
              postedOn: new Date(f.postedOn),
            });
          }
        } else {
          const levyFine = Math.max(0, Number(data.monthlyLevyFine) || 0);
          if (levyFine > 0) {
            finesToCreate.push({
              memberId: member.id,
              type: FineType.CONTRIBUTION,
              amount: new Decimal(levyFine),
              paidAmount: new Decimal(0),
              waivedAmount: new Decimal(0),
              status: FineStatus.PENDING,
              postedOn: new Date(),
            });
          }

          const loanFine = Math.max(0, Number(data.loanInterestFine) || 0);
          if (loanFine > 0) {
            finesToCreate.push({
              memberId: member.id,
              type: FineType.LOAN_INTEREST,
              amount: new Decimal(loanFine),
              paidAmount: new Decimal(0),
              waivedAmount: new Decimal(0),
              status: FineStatus.PENDING,
              postedOn: new Date(),
            });
          }
        }

        if (finesToCreate.length > 0) {
          await tx.fine.createMany({ data: finesToCreate });
        }
      },
      {
        maxWait: 10000,
        timeout: 30000,
      }
    );

    await auditLog({
      userId: user.id,
      action: 'CREATE_EXISTING_MEMBER',
      entity: 'Member',
      entityId: member.id,
      after: {
        memberNo: member.memberNo,
        fullName: member.fullName,
        memberClass: chosenClass,
      },
    });

    revalidatePath('/members');
    return { success: true, memberId: member.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}

// ── Developer Actions: Remove Member & Reset All Records ──

export async function removeMemberAction(_memberId: string) {
  await requireRole(Role.ADMIN);
  return { error: 'Developer actions are disabled.' };
}

export async function resetAllRecordsAction() {
  await requireRole(Role.ADMIN);
  return { error: 'Developer actions are disabled.' };
}
