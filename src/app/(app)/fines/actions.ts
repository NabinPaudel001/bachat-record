'use server';

import { waiveFine } from '@/server/services/loanService';
import { requireRole } from '@/server/auth/rbac';
import { auditLog } from '@/server/audit';
import { prisma } from '@/server/db';
import { bsMonthName } from '@/lib/format';
import { revalidatePath } from 'next/cache';
import { Role } from '@prisma/client';

export async function waiveFineAction(params: {
  fineId: string;
  waiveAmount?: number;
  reason: string;
}) {
  const admin = await requireRole(Role.ADMIN);

  try {
    const fineDetail = await prisma.fine.findUnique({
      where: { id: params.fineId },
      include: {
        contributionDue: { select: { bsYear: true, bsMonth: true, amount: true } },
      },
    });

    const updated = await waiveFine({
      fineId: params.fineId,
      waiveAmount: params.waiveAmount,
      reason: params.reason,
      adminUser: admin,
    });

    const levyMonth = fineDetail?.contributionDue
      ? `${bsMonthName(fineDetail.contributionDue.bsMonth)} ${fineDetail.contributionDue.bsYear} BS`
      : null;

    await auditLog({
      userId: admin.id,
      action: 'WAIVE_FINE',
      entity: 'Fine',
      entityId: params.fineId,
      after: {
        waivedAmount: updated.waivedAmount,
        status: updated.status,
        reason: params.reason,
        fineType: updated.type,
        levyMonth,
        contributionDueId: updated.contributionDueId,
        waivedBy: { id: admin.id, name: admin.name, email: admin.email, role: admin.role },
      },
    });

    revalidatePath('/fines');
    revalidatePath('/register');
    revalidatePath('/members');
    revalidatePath('/pending');
    revalidatePath('/dashboard');
    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}
