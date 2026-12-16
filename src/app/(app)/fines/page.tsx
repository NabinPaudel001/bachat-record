import { prisma } from '@/server/db';
import { requireRole } from '@/server/auth/rbac';
import { Card, CardContent } from '@/components/ui/card';
import Link from 'next/link';
import { Role } from '@prisma/client';
import { FinesList, FineData } from './fines-list';
import { bsMonthName, formatNPR } from '@/lib/format';
import { bsFromAd } from '@/server/engines/bs';

export const runtime = 'nodejs';

export default async function FinesPage({
  searchParams,
}: {
  searchParams: Promise<{
    type?: string;
    status?: string;
    search?: string;
    memberId?: string;
    bsYear?: string;
    bsMonth?: string;
    fineId?: string;
  }>;
}) {
  const { type, status, search, memberId, bsYear, bsMonth, fineId } = await searchParams;
  const user = await requireRole(Role.ADMIN, Role.TREASURER, Role.HELPER);
  const isAdmin = user.role === Role.ADMIN;

  const targetBsYear = bsYear ? parseInt(bsYear, 10) : undefined;
  const targetBsMonth = bsMonth ? parseInt(bsMonth, 10) : undefined;

  const [finesRaw, users] = await Promise.all([
    prisma.fine.findMany({
      where: {
        id: fineId || undefined,
        memberId: memberId || undefined,
        type: type ? (type as 'CONTRIBUTION' | 'LOAN_INTEREST') : undefined,
        status: status ? (status as 'PENDING' | 'PARTIAL' | 'PAID' | 'WAIVED') : undefined,
        member: search
          ? {
              OR: [
                { fullName: { contains: search, mode: 'insensitive' } },
                { memberNo: { contains: search, mode: 'insensitive' } },
                { phone: { contains: search, mode: 'insensitive' } },
              ],
            }
          : undefined,
      },
      include: {
        member: { select: { id: true, memberNo: true, fullName: true, phone: true } },
        contributionDue: {
          select: {
            id: true,
            bsYear: true,
            bsMonth: true,
            amount: true,
            paidAmount: true,
            graceEnd: true,
            status: true,
          },
        },
      },
      orderBy: { postedOn: 'desc' },
    }),
    prisma.user.findMany({ select: { id: true, name: true, role: true } }),
  ]);

  const loanPeriodIds = finesRaw
    .map((f) => f.loanInterestPeriodId)
    .filter((id): id is string => Boolean(id));

  const loanPeriods =
    loanPeriodIds.length > 0
      ? await prisma.loanInterestPeriod.findMany({
          where: { id: { in: loanPeriodIds } },
          include: { loan: { select: { loanNo: true } } },
        })
      : [];
  const loanPeriodMap = new Map(loanPeriods.map((p) => [p.id, p]));

  const userMap = new Map(users.map((u) => [u.id, u]));

  const filteredRaw = finesRaw.filter((f) => {
    if (targetBsYear && targetBsMonth) {
      if (f.contributionDue) {
        return f.contributionDue.bsYear === targetBsYear && f.contributionDue.bsMonth === targetBsMonth;
      }
      if (f.loanInterestPeriodId) {
        const lp = loanPeriodMap.get(f.loanInterestPeriodId);
        return lp ? lp.bsYear === targetBsYear && lp.bsMonth === targetBsMonth : false;
      }
      return false;
    }
    return true;
  });

  const fines: FineData[] = filteredRaw.map((f) => {
    const waivedBy = f.waivedById ? userMap.get(f.waivedById) : undefined;
    const postedBs = bsFromAd(f.postedOn);
    const postedBsStr = `${postedBs.year}-${String(postedBs.month).padStart(2, '0')}-${String(postedBs.day).padStart(2, '0')} BS`;

    let levyMonthLabel = 'Unlinked / Opening Balance';
    let levyDetail = 'Historical fine record';
    let dueBsYear: number | null = null;
    let dueBsMonth: number | null = null;

    if (f.contributionDue) {
      const cd = f.contributionDue;
      dueBsYear = cd.bsYear;
      dueBsMonth = cd.bsMonth;
      levyMonthLabel = `${bsMonthName(cd.bsMonth)} ${cd.bsYear} BS`;
      const graceBs = bsFromAd(cd.graceEnd);
      const graceStr = `${graceBs.year}-${String(graceBs.month).padStart(2, '0')}-${String(graceBs.day).padStart(2, '0')} BS`;
      levyDetail = `Monthly Levy: ${formatNPR(cd.amount.toString())} (Paid: ${formatNPR(cd.paidAmount.toString())}, Due Status: ${cd.status}) • Grace ended: ${graceStr}`;
    } else if (f.loanInterestPeriodId) {
      const lp = loanPeriodMap.get(f.loanInterestPeriodId);
      if (lp) {
        dueBsYear = lp.bsYear;
        dueBsMonth = lp.bsMonth;
        levyMonthLabel = `${bsMonthName(lp.bsMonth)} ${lp.bsYear} BS`;
        const graceBs = bsFromAd(lp.graceEnd);
        const graceStr = `${graceBs.year}-${String(graceBs.month).padStart(2, '0')}-${String(graceBs.day).padStart(2, '0')} BS`;
        levyDetail = `Loan ${lp.loan.loanNo} Interest: ${formatNPR(lp.accrued.toString())} (Paid: ${formatNPR(lp.paid.toString())}) • Grace ended: ${graceStr}`;
      }
    }

    return {
      id: f.id,
      type: f.type,
      amount: Number(f.amount),
      paidAmount: Number(f.paidAmount),
      waivedAmount: Number(f.waivedAmount),
      postedOn: `${postedBsStr} (${f.postedOn.toISOString().split('T')[0]})`,
      status: f.status,
      waivedByName: waivedBy ? `${waivedBy.name} (${waivedBy.role})` : f.waivedById ?? null,
      waiveReason: f.waiveReason ?? null,
      dueBsYear,
      dueBsMonth,
      levyMonthLabel,
      levyDetail,
      member: {
        id: f.member.id,
        memberNo: f.member.memberNo,
        fullName: f.member.fullName,
        phone: f.member.phone,
      },
    };
  });

  const defaultExpandedMemberId =
    memberId || (fines.length > 0 && new Set(fines.map((f) => f.member.id)).size === 1 ? fines[0]!.member.id : null);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Fines & Penalties</h1>
          <p className="text-sm text-muted-foreground">
            Manage overdue contribution and loan interest penalty fines, payments, and waivers
          </p>
        </div>
        {(memberId || targetBsYear || fineId) && (
          <div className="flex items-center gap-2">
            {targetBsYear && (
              <Link
                href={`/register?year=${targetBsYear}`}
                className="px-3 py-1.5 text-xs rounded border hover:bg-muted font-medium"
              >
                ← Back to {targetBsYear} BS Register
              </Link>
            )}
            <Link
              href="/fines"
              className="px-3 py-1.5 text-xs rounded bg-secondary hover:bg-secondary/80 font-medium"
            >
              Show All Fines
            </Link>
          </div>
        )}
      </div>

      {(memberId || (targetBsYear && targetBsMonth)) && (
        <div className="rounded-lg border border-orange-300 bg-orange-50/60 dark:bg-orange-950/20 px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-semibold text-orange-800 dark:text-orange-300">
              Focused Fine View:
            </span>{' '}
            {fines[0]?.member ? `${fines[0].member.fullName} (${fines[0].member.memberNo})` : 'Selected Member'}
            {targetBsYear && targetBsMonth ? ` — ${bsMonthName(targetBsMonth)} ${targetBsYear} BS` : ''}
          </div>
          <span className="text-xs text-muted-foreground">
            Review the levy detail below and decide whether to waive or keep the imposed fine.
          </span>
        </div>
      )}

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <form method="GET" className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[200px]">
              <input
                type="text"
                name="search"
                defaultValue={search ?? ''}
                placeholder="Search member by name, number, or phone..."
                className="h-9 w-full rounded border bg-background px-3 text-sm placeholder:text-muted-foreground"
              />
            </div>
            <select
              name="type"
              defaultValue={type ?? ''}
              className="h-9 rounded border bg-background px-3 text-sm"
            >
              <option value="">All Fine Types</option>
              <option value="CONTRIBUTION">Contribution Fines (NPR 200)</option>
              <option value="LOAN_INTEREST">Loan Interest Fines (NPR 100)</option>
            </select>
            <select
              name="status"
              defaultValue={status ?? ''}
              className="h-9 rounded border bg-background px-3 text-sm"
            >
              <option value="">All Statuses</option>
              <option value="PENDING">Pending (Unpaid)</option>
              <option value="PARTIAL">Partially Paid</option>
              <option value="PAID">Paid in Full</option>
              <option value="WAIVED">Waived by Admin</option>
            </select>
            <button
              type="submit"
              className="h-9 rounded bg-secondary px-4 text-sm font-medium hover:bg-secondary/80"
            >
              Filter
            </button>
            <Link href="/fines" className="text-xs text-muted-foreground hover:underline ml-auto">
              Clear filters
            </Link>
          </form>
        </CardContent>
      </Card>

      {/* Fines List (Member-wise Accordion & Summaries) */}
      <FinesList
        fines={fines}
        isAdmin={isAdmin}
        defaultExpandedMemberId={defaultExpandedMemberId}
        targetFineId={fineId ?? null}
      />
    </div>
  );
}
