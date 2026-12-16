import { prisma } from '@/server/db';
import { requireRole } from '@/server/auth/rbac';
import { syncAllFinancials } from '@/server/services/syncService';
import { formatNPR } from '@/lib/format';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Role } from '@prisma/client';
import { PaymentForm } from './payment-form';
import { VoidPaymentModal } from './void-payment-modal';

export const runtime = 'nodejs';

export default async function RecordPaymentPage({
  searchParams,
}: {
  searchParams: Promise<{ memberId?: string }>;
}) {
  const { memberId } = await searchParams;
  const currentUser = await requireRole(Role.ADMIN, Role.TREASURER, Role.HELPER);

  // Auto-sync active members' 2083 dues, daily loan interest accruals, and missed fines
  await syncAllFinancials();

  const [members, recentPayments, staffUsers] = await Promise.all([
    prisma.member.findMany({
    where: { status: 'ACTIVE' },
    select: {
      id: true,
      memberNo: true,
      fullName: true,
      monthlyAmount: true,
      advanceBalance: true,
      loans: {
        where: { status: 'ACTIVE' },
        select: {
          id: true,
          loanNo: true,
          principalOutstanding: true,
          periods: {
            select: {
              id: true,
              bsYear: true,
              bsMonth: true,
              accrued: true,
              paid: true,
              capitalised: true,
              finalised: true,
            },
            orderBy: [{ bsYear: 'asc' }, { bsMonth: 'asc' }],
          },
        },
      },
      dues: {
        select: {
          id: true,
          bsYear: true,
          bsMonth: true,
          amount: true,
          paidAmount: true,
          status: true,
        },
        orderBy: [{ bsYear: 'asc' }, { bsMonth: 'asc' }],
      },
      fines: {
        where: { status: { in: ['PENDING', 'PARTIAL'] } },
        select: {
          id: true,
          type: true,
          amount: true,
          paidAmount: true,
          waivedAmount: true,
          postedOn: true,
          status: true,
          contributionDueId: true,
          loanInterestPeriodId: true,
          contributionDue: {
            select: {
              bsYear: true,
              bsMonth: true,
            },
          },
        },
        orderBy: { postedOn: 'asc' },
      },
    },
    orderBy: { memberNo: 'asc' },
  }),
    prisma.payment.findMany({
      orderBy: { createdAt: 'desc' },
      take: 15,
      include: {
        member: { select: { memberNo: true, fullName: true } },
      },
    }),
    prisma.user.findMany({
      select: { id: true, name: true, role: true },
    }),
  ]);

  const loanPeriodIds = Array.from(
    new Set(
      members
        .flatMap((m) => m.fines)
        .map((f) => f.loanInterestPeriodId)
        .filter((id): id is string => Boolean(id))
    )
  );
  const loanPeriods =
    loanPeriodIds.length > 0
      ? await prisma.loanInterestPeriod.findMany({
          where: { id: { in: loanPeriodIds } },
          select: {
            id: true,
            bsYear: true,
            bsMonth: true,
            loan: { select: { loanNo: true } },
          },
        })
      : [];
  const loanPeriodMap = new Map(loanPeriods.map((p) => [p.id, p]));

  const userMap = new Map(staffUsers.map((u) => [u.id, u]));
  const canRevert = currentUser.role === Role.ADMIN || currentUser.role === Role.TREASURER;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Record Payment</h1>
          <p className="text-sm text-muted-foreground">
            Post payments with real-time member records, priority deduction, and automatic allocation preview
          </p>
        </div>
        <div className="text-xs px-3 py-1.5 rounded-md border bg-muted/40 text-muted-foreground">
          Recording as: <span className="font-semibold text-foreground">{currentUser.name}</span> ({currentUser.role})
        </div>
      </div>

      <PaymentForm
        members={members.map((m) => ({
          id: m.id,
          memberNo: m.memberNo,
          fullName: m.fullName,
          monthlyAmount: m.monthlyAmount.toString(),
          advanceBalance: m.advanceBalance.toString(),
          loans: m.loans.map((l) => ({
            id: l.id,
            loanNo: l.loanNo,
            principalOutstanding: l.principalOutstanding.toString(),
            periods: l.periods.map((p) => ({
              id: p.id,
              bsYear: p.bsYear,
              bsMonth: p.bsMonth,
              accrued: p.accrued.toString(),
              paid: p.paid.toString(),
              capitalised: p.capitalised.toString(),
              finalised: p.finalised,
            })),
          })),
          dues: m.dues.map((d) => ({
            id: d.id,
            bsYear: d.bsYear,
            bsMonth: d.bsMonth,
            amount: d.amount.toString(),
            paidAmount: d.paidAmount.toString(),
            status: d.status,
          })),
          fines: m.fines.map((f) => {
            const linkedPeriod = f.loanInterestPeriodId
              ? loanPeriodMap.get(f.loanInterestPeriodId)
              : undefined;
            return {
              id: f.id,
              type: f.type,
              amount: f.amount.toString(),
              paidAmount: f.paidAmount.toString(),
              waivedAmount: f.waivedAmount.toString(),
              postedOn: f.postedOn.toISOString(),
              status: f.status,
              contributionDueId: f.contributionDueId,
              loanInterestPeriodId: f.loanInterestPeriodId,
              bsYear: f.contributionDue?.bsYear ?? linkedPeriod?.bsYear ?? null,
              bsMonth: f.contributionDue?.bsMonth ?? linkedPeriod?.bsMonth ?? null,
              loanNo: linkedPeriod?.loan.loanNo ?? null,
            };
          }),
        }))}
        defaultMemberId={memberId}
      />

      <Card>
        <CardHeader className="p-4 border-b">
          <CardTitle className="text-sm font-semibold">Recent Recorded Payments</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/40 border-b uppercase text-muted-foreground">
              <tr>
                <th className="p-3">Receipt</th>
                <th className="p-3">Member</th>
                <th className="p-3">Kind / Method</th>
                <th className="p-3 text-right">Amount</th>
                <th className="p-3">Date</th>
                <th className="p-3">Recorded By</th>
                <th className="p-3">Status</th>
                {canRevert && <th className="p-3 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y">
              {recentPayments.length === 0 ? (
                <tr>
                  <td colSpan={canRevert ? 8 : 7} className="p-4 text-center text-muted-foreground">
                    No payments recorded yet.
                  </td>
                </tr>
              ) : (
                recentPayments.map((p) => {
                  const enteredBy = userMap.get(p.enteredById);
                  const approvedBy = p.approvedById ? userMap.get(p.approvedById) : undefined;
                  return (
                    <tr key={p.id} className="hover:bg-muted/20">
                      <td className="p-3 font-mono font-medium">{p.receiptNo}</td>
                      <td className="p-3">
                        <span className="font-medium">{p.member.fullName}</span>
                        <span className="ml-1 text-muted-foreground">({p.member.memberNo})</span>
                      </td>
                      <td className="p-3 text-muted-foreground">
                        {p.kind} • {p.method}
                      </td>
                      <td className="p-3 text-right font-mono font-semibold text-emerald-600">
                        {formatNPR(p.amount.toString())}
                      </td>
                      <td className="p-3 font-mono text-muted-foreground">
                        {p.paymentDate.toISOString().split('T')[0]}
                      </td>
                      <td className="p-3">
                        {enteredBy ? (
                          <div>
                            <span className="font-medium">{enteredBy.name}</span>
                            <span className="ml-1 text-[10px] text-muted-foreground">({enteredBy.role})</span>
                          </div>
                        ) : (
                          <span className="font-mono text-muted-foreground">{p.enteredById}</span>
                        )}
                        {approvedBy && approvedBy.id !== p.enteredById && (
                          <div className="text-[10px] text-muted-foreground">
                            Approved: {approvedBy.name}
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <Badge
                          variant={
                            p.status === 'POSTED'
                              ? 'success'
                              : p.status === 'VOIDED'
                              ? 'destructive'
                              : 'warning'
                          }
                          className="text-[10px]"
                        >
                          {p.status}
                        </Badge>
                        {p.status === 'VOIDED' && p.voidReason && (
                          <div className="text-[10px] text-muted-foreground mt-0.5 max-w-[160px] truncate" title={p.voidReason}>
                            {p.voidReason}
                          </div>
                        )}
                      </td>
                      {canRevert && (
                        <td className="p-3 text-right">
                          {p.status !== 'VOIDED' && (
                            <VoidPaymentModal
                              paymentId={p.id}
                              receiptNo={p.receiptNo}
                              memberName={`${p.member.fullName} (${p.member.memberNo})`}
                              amount={p.amount.toString()}
                              status={p.status}
                            />
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
