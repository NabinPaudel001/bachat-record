'use server';

import { convertInterestToPrincipal, renewLoan } from '@/server/services/loanService';
import { requireRole } from '@/server/auth/rbac';
import { auditLog } from '@/server/audit';
import { revalidatePath } from 'next/cache';
import { Role } from '@prisma/client';

export async function capitaliseInterestAction(params: {
  loanId: string;
  amount: number;
  reason: string;
}) {
  const admin = await requireRole(Role.ADMIN);

  try {
    const updatedLoan = await convertInterestToPrincipal({
      loanId: params.loanId,
      amount: params.amount,
      reason: params.reason,
      adminUser: admin,
    });

    await auditLog({
      userId: admin.id,
      action: 'CAPITALISE_LOAN_INTEREST',
      entity: 'Loan',
      entityId: params.loanId,
      after: {
        principalOutstanding: updatedLoan.principalOutstanding,
        capitalisedAmount: params.amount,
        reason: params.reason,
      },
    });

    revalidatePath(`/loans/${params.loanId}`);
    revalidatePath('/loans');
    revalidatePath('/ledger');
    revalidatePath('/dashboard');

    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}

export async function renewLoanAction(params: {
  loanId: string;
  renewalDate: string;
  reason?: string;
}) {
  const user = await requireRole(Role.ADMIN, Role.TREASURER);

  try {
    const { loan, serviceCharge } = await renewLoan({
      loanId: params.loanId,
      renewalDate: new Date(params.renewalDate),
      reason: params.reason,
      user,
    });

    await auditLog({
      userId: user.id,
      action: 'RENEW_LOAN',
      entity: 'Loan',
      entityId: params.loanId,
      after: {
        loanNo: loan.loanNo,
        serviceCharge: serviceCharge.toString(),
        lastRenewedOn: loan.lastRenewedOn,
        nextRenewalOn: loan.nextRenewalOn,
        renewalCount: loan.renewalCount,
        reason: params.reason || null,
        renewedBy: { id: user.id, name: user.name, role: user.role },
      },
    });

    revalidatePath(`/loans/${params.loanId}`);
    revalidatePath('/loans');
    revalidatePath('/ledger');
    revalidatePath('/reports');
    revalidatePath('/dashboard');

    return { success: true, serviceCharge: serviceCharge.toString() };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}
