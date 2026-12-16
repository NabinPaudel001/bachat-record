'use server';

import { recordPayment, voidPayment } from '@/server/services/paymentService';
import { PaymentType } from '@/server/engines/paymentAllocation';
import { requireRole } from '@/server/auth/rbac';
import { auditLog } from '@/server/audit';
import { revalidatePath } from 'next/cache';
import { PaymentKind, Role } from '@prisma/client';

export async function recordPaymentAction(params: {
  memberId: string;
  kind?: 'CONTRIBUTION' | 'LOAN';
  paymentType?: PaymentType;
  loanId?: string;
  amount: number;
  method: string;
  paymentDate: string;
  receiptNo: string;
  idempotencyKey: string;
  note?: string;
}) {
  const user = await requireRole(Role.ADMIN, Role.TREASURER, Role.HELPER);

  try {
    const payment = await recordPayment({
      memberId: params.memberId,
      kind: params.kind as PaymentKind,
      paymentType: params.paymentType,
      loanId: params.loanId,
      amount: params.amount,
      method: params.method,
      paymentDate: new Date(params.paymentDate),
      receiptNo: params.receiptNo,
      idempotencyKey: params.idempotencyKey,
      note: params.note,
      user,
    });

    await auditLog({
      userId: user.id,
      action: 'RECORD_PAYMENT',
      entity: 'Payment',
      entityId: payment.id,
      after: {
        receiptNo: payment.receiptNo,
        memberId: params.memberId,
        kind: payment.kind,
        amount: payment.amount,
        method: payment.method,
        status: payment.status,
        recordedBy: { id: user.id, name: user.name, email: user.email, role: user.role },
      },
    });

    revalidatePath('/payments');
    revalidatePath('/register');
    revalidatePath('/pending');
    revalidatePath(`/members/${params.memberId}`);
    revalidatePath('/dashboard');

    return { success: true, paymentId: payment.id, status: payment.status };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}

export async function voidPaymentAction(params: {
  paymentId: string;
  reason: string;
}) {
  const user = await requireRole(Role.ADMIN, Role.TREASURER);

  try {
    const voided = await voidPayment({
      paymentId: params.paymentId,
      reason: params.reason,
      user,
    });

    await auditLog({
      userId: user.id,
      action: 'VOID_PAYMENT',
      entity: 'Payment',
      entityId: voided.id,
      after: {
        receiptNo: voided.receiptNo,
        memberId: voided.memberId,
        amount: voided.amount,
        status: voided.status,
        voidReason: voided.voidReason,
        voidedBy: { id: user.id, name: user.name, email: user.email, role: user.role },
      },
    });

    revalidatePath('/payments');
    revalidatePath('/register');
    revalidatePath('/pending');
    revalidatePath('/ledger');
    revalidatePath('/fines');
    revalidatePath('/loans');
    revalidatePath(`/members/${voided.memberId}`);
    revalidatePath('/dashboard');
    revalidatePath('/reports');

    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}
