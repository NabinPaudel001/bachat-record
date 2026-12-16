import { getMemberProfile } from '@/server/services/memberService';
import { requireRole } from '@/server/auth/rbac';
import { formatBSDate, formatNPR, bsMonthName } from '@/lib/format';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Role } from '@prisma/client';
import { CloseAccountModal } from './close-account-modal';
import { EditMemberModal } from './edit-member-modal';
import { MemberStatement } from './member-statement';
import { todayNPT } from '@/server/engines/bs';

export const runtime = 'nodejs';

export default async function MemberDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab = 'overview' } = await searchParams;
  const user = await requireRole(Role.ADMIN, Role.TREASURER, Role.HELPER);

  const member = await getMemberProfile(id, user.role);
  if (!member) {
    notFound();
  }

  const activeLoan = member.loans.find((l) => l.status === 'ACTIVE');
  const isAdmin = user.role === Role.ADMIN;
  const todayAd = todayNPT().toISOString().split('T')[0];

  return (
    <div className="space-y-6">
      {/* Member Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b pb-4 print:hidden">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight">{member.fullName}</h1>
            <Badge variant="outline" className="text-sm font-mono">
              {member.memberNo}
            </Badge>
            <Badge variant="secondary">Class {member.memberClass.replace(/^Class\s*/i, '')}</Badge>
            <Badge
              variant={member.status === 'ACTIVE' ? 'success' : 'destructive'}
              className="text-xs"
            >
              {member.status}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            Joined: {formatBSDate(member.joinBsYear, member.joinBsMonth, 1, member.joinDate)} • Phone: {member.phone}
            {member.previousMemberId && (
              <span className="ml-2 font-medium text-amber-600">• Previously member record exists</span>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {member.status === 'ACTIVE' && (
            <>
              <Link
                href={`/payments?memberId=${member.id}`}
                className="inline-flex items-center justify-center rounded-md text-sm font-medium bg-primary text-primary-foreground px-4 py-2 hover:bg-primary/90 shadow-sm"
              >
                Record Payment
              </Link>
              {isAdmin && (
                <>
                  <EditMemberModal
                    member={{
                      id: member.id,
                      fullName: member.fullName,
                      phone: member.phone,
                      altPhone: member.altPhone,
                      email: member.email,
                      permanentAddress: member.permanentAddress,
                      currentAddress: member.currentAddress,
                      bankDetails: member.bankDetails,
                      notes: member.notes,
                      nomineeName: member.nomineeName,
                      nomineeRelation: member.nomineeRelation,
                      nomineePhone: member.nomineePhone,
                      monthlyAmount: member.monthlyAmount.toString(),
                      joinDate: member.joinDate.toISOString().split('T')[0],
                      dob: member.dob ? member.dob.toISOString().split('T')[0] : null,
                      idNumber: member.idNumber,
                    }}
                  />
                  <CloseAccountModal
                    member={{
                      id: member.id,
                      fullName: member.fullName,
                      memberNo: member.memberNo,
                      totalDeposited: member.totalDeposited.toString(),
                      totalLoanPrincipal: member.totalLoanPrincipal.toString(),
                      guarantees: member.guarantees.map((g) => ({
                        id: g.id,
                        loan: {
                          status: g.loan.status,
                          loanNo: g.loan.loanNo,
                        },
                      })),
                    }}
                  />
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Summary KPI Tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 print:hidden">
        <Card className="p-4">
          <div className="text-xs font-medium text-muted-foreground">Total Deposited</div>
          <div className="text-lg font-bold text-emerald-600 mt-1 font-mono">
            {formatNPR(member.totalDeposited)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-muted-foreground">Pending Contribution</div>
          <div className="text-lg font-bold text-rose-600 mt-1 font-mono">
            {formatNPR(member.pendingContribution)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-muted-foreground">Pending Fines (Total)</div>
          <div className="text-lg font-bold text-orange-600 mt-1 font-mono">
            {formatNPR(member.pendingFinesContribution.plus(member.pendingFinesLoan))}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-muted-foreground">Active Loan Principal</div>
          <div className="text-lg font-bold text-blue-600 mt-1 font-mono">
            {formatNPR(member.totalLoanPrincipal)}
          </div>
        </Card>
      </div>

      {/* Tabs Bar */}
      <div className="border-b flex gap-4 text-sm font-medium print:hidden">
        <Link
          href={`/members/${member.id}?tab=overview`}
          className={`pb-2 border-b-2 transition-colors ${
            tab === 'overview'
              ? 'border-primary text-primary font-bold'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Overview
        </Link>
        <Link
          href={`/members/${member.id}?tab=contributions`}
          className={`pb-2 border-b-2 transition-colors ${
            tab === 'contributions'
              ? 'border-primary text-primary font-bold'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Contributions ({member.dues.length})
        </Link>
        <Link
          href={`/members/${member.id}?tab=loans`}
          className={`pb-2 border-b-2 transition-colors ${
            tab === 'loans'
              ? 'border-primary text-primary font-bold'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Loans ({member.loans.length})
        </Link>
        <Link
          href={`/members/${member.id}?tab=fines`}
          className={`pb-2 border-b-2 transition-colors ${
            tab === 'fines'
              ? 'border-primary text-primary font-bold'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Fines ({member.fines.length})
        </Link>
        <Link
          href={`/members/${member.id}?tab=statement`}
          className={`pb-2 border-b-2 transition-colors ${
            tab === 'statement'
              ? 'border-primary text-primary font-bold'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Statement (Print)
        </Link>
      </div>

      {/* Tab: Overview */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Card>
            <CardHeader className="p-4 border-b">
              <CardTitle className="text-base">Personal & Nominee Details</CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-3 text-sm">
              <div className="flex justify-between py-1 border-b">
                <span className="text-muted-foreground">Permanent Address</span>
                <span className="font-medium">{member.permanentAddress}</span>
              </div>
              <div className="flex justify-between py-1 border-b">
                <span className="text-muted-foreground">Current Address</span>
                <span className="font-medium">{member.currentAddress || '—'}</span>
              </div>
              <div className="flex justify-between py-1 border-b">
                <span className="text-muted-foreground">Citizenship / ID Number</span>
                <span className="font-medium font-mono">
                  {member.idNumber ? member.idNumber : '[Confidential / Hidden]'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b">
                <span className="text-muted-foreground">Phone Number</span>
                <span className="font-medium font-mono">
                  {member.phone}{member.altPhone ? ` / ${member.altPhone}` : ''}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b">
                <span className="text-muted-foreground">Monthly Installment</span>
                <span className="font-medium">{formatNPR(member.monthlyAmount.toString())}</span>
              </div>
              <div className="flex justify-between py-1 border-b">
                <span className="text-muted-foreground">Advance Credit Balance</span>
                <span className="font-medium text-emerald-600">{formatNPR(member.advanceBalance.toString())}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted-foreground">Nominee</span>
                <span className="font-medium">
                  {member.nomineeName ? `${member.nomineeName} (${member.nomineeRelation ?? 'Nominee'})` : 'None'}
                </span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="p-4 border-b">
              <CardTitle className="text-base">Guarantor Information</CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-4 text-sm">
              <div>
                <h4 className="text-xs font-bold uppercase text-muted-foreground">
                  Guarantor on Active Loans (Reference only)
                </h4>
                {member.guarantees.length === 0 ? (
                  <p className="text-muted-foreground text-xs mt-2">Not currently a guarantor for any loans.</p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {member.guarantees.map((g) => (
                      <li key={g.id} className="p-2 border rounded bg-muted/20 flex justify-between items-center">
                        <div>
                          <span className="font-medium">Loan {g.loan.loanNo}</span>
                          <span className="text-xs text-muted-foreground block">
                            Borrower: {g.loan.borrower.fullName} ({g.loan.borrower.memberNo})
                          </span>
                        </div>
                        <Badge variant="outline" className="text-[10px]">
                          Ref Only
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {activeLoan && (
                <div className="border-t pt-3">
                  <h4 className="text-xs font-bold uppercase text-muted-foreground">
                    Guarantors for Member&apos;s Active Loan ({activeLoan.loanNo})
                  </h4>
                  <ul className="mt-2 space-y-1">
                    {activeLoan.guarantors.map((ag) => (
                      <li key={ag.id} className="text-xs text-muted-foreground flex justify-between">
                        <span>
                          {ag.member.fullName} ({ag.member.memberNo})
                        </span>
                        <span className="text-[10px] text-muted-foreground">Reference Only</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab: Contributions */}
      {tab === 'contributions' && (
        <Card>
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-base">Monthly Installment Dues & Payments</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="border-b text-xs text-muted-foreground uppercase bg-muted/40">
                <tr>
                  <th className="p-3">BS Month</th>
                  <th className="p-3">Grace Day</th>
                  <th className="p-3 text-right">Due Amount</th>
                  <th className="p-3 text-right">Paid Amount</th>
                  <th className="p-3 text-right">Balance Owed</th>
                  <th className="p-3 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {member.dues.map((d) => {
                  const amt = Number(d.amount);
                  const paid = Number(d.paidAmount);
                  const owed = Math.max(0, amt - paid);
                  return (
                    <tr key={d.id} className="hover:bg-muted/30">
                      <td className="p-3 font-medium">
                        {d.bsYear} {bsMonthName(d.bsMonth)}
                      </td>
                      <td className="p-3 text-muted-foreground">
                        Day 10 of next month
                      </td>
                      <td className="p-3 text-right font-mono">{formatNPR(amt)}</td>
                      <td className="p-3 text-right font-mono text-emerald-600">
                        {formatNPR(paid)}
                      </td>
                      <td className="p-3 text-right font-mono text-rose-600">
                        {owed > 0 ? formatNPR(owed) : '—'}
                      </td>
                      <td className="p-3 text-center">
                        <Badge
                          variant={d.status === 'PAID' ? 'success' : d.status === 'PARTIAL' ? 'warning' : 'destructive'}
                          className="text-[10px]"
                        >
                          {d.status}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Tab: Loans */}
      {tab === 'loans' && (
        <div className="space-y-6">
          <Card>
            <CardHeader className="p-4 border-b flex flex-row items-center justify-between">
              <CardTitle className="text-base">Loan History & Active Loans</CardTitle>
              <Link
                href="/loans"
                className="text-xs font-medium text-primary hover:underline"
              >
                Go to Loans Management →
              </Link>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b text-xs text-muted-foreground uppercase bg-muted/40">
                  <tr>
                    <th className="p-3">Loan No</th>
                    <th className="p-3">Disbursed / Purpose</th>
                    <th className="p-3 text-right">Original Amount</th>
                    <th className="p-3 text-right">Principal Outstanding</th>
                    <th className="p-3 text-right">Rate</th>
                    <th className="p-3 text-right">Unpaid Interest</th>
                    <th className="p-3">Guarantors (Ref)</th>
                    <th className="p-3 text-center">Status</th>
                    <th className="p-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {member.loans.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-6 text-center text-muted-foreground">
                        No loans recorded for this member.
                      </td>
                    </tr>
                  ) : (
                    member.loans.map((l) => {
                      const unpaidInterest = l.periods.reduce((sum, p) => {
                        const unp = Number(p.accrued) - Number(p.paid) - Number(p.capitalised);
                        return sum + (unp > 0 ? unp : 0);
                      }, 0);

                      return (
                        <tr key={l.id} className="hover:bg-muted/30">
                          <td className="p-3 font-mono font-semibold text-primary">
                            <Link href={`/loans/${l.id}`} className="hover:underline">
                              {l.loanNo}
                            </Link>
                          </td>
                          <td className="p-3 text-xs">
                            <div className="font-medium">
                              {l.disbursedOn ? l.disbursedOn.toISOString().split('T')[0] : 'Pending Approval'}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              {l.purpose || '—'}
                            </div>
                          </td>
                          <td className="p-3 text-right font-mono">
                            {formatNPR(l.amount.toString())}
                          </td>
                          <td className="p-3 text-right font-mono font-bold text-blue-600">
                            {formatNPR(l.principalOutstanding.toString())}
                          </td>
                          <td className="p-3 text-right font-mono text-xs">
                            {Number(l.rateAtStart).toFixed(2)}%
                          </td>
                          <td className="p-3 text-right font-mono text-amber-600">
                            {unpaidInterest > 0 ? formatNPR(unpaidInterest) : '—'}
                          </td>
                          <td className="p-3 text-xs text-muted-foreground">
                            {l.guarantors.length > 0
                              ? l.guarantors.map((g) => `${g.member.fullName} (${g.member.memberNo})`).join(', ')
                              : '—'}
                          </td>
                          <td className="p-3 text-center">
                            <Badge
                              variant={
                                l.status === 'ACTIVE'
                                  ? 'success'
                                  : l.status === 'PENDING_APPROVAL'
                                  ? 'warning'
                                  : 'secondary'
                              }
                              className="text-[10px]"
                            >
                              {l.status}
                            </Badge>
                          </td>
                          <td className="p-3 text-right">
                            <Link
                              href={`/loans/${l.id}`}
                              className="text-xs font-semibold text-primary hover:underline"
                            >
                              Manage →
                            </Link>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>

          {member.loans.some((l) => l.events.length > 0) && (
            <Card>
              <CardHeader className="p-4 border-b">
                <CardTitle className="text-base">Loan Activity &amp; Events</CardTitle>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="border-b text-xs text-muted-foreground uppercase bg-muted/40">
                    <tr>
                      <th className="p-3">Date</th>
                      <th className="p-3">Loan No</th>
                      <th className="p-3">Event Type</th>
                      <th className="p-3">Reason / Note</th>
                      <th className="p-3 text-right">Amount</th>
                      <th className="p-3 text-right">Principal After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {member.loans
                      .flatMap((l) =>
                        l.events.map((ev) => ({
                          ...ev,
                          loanNo: l.loanNo,
                          loanId: l.id,
                        }))
                      )
                      .sort((a, b) => b.eventDate.getTime() - a.eventDate.getTime())
                      .map((ev) => (
                        <tr key={ev.id} className="hover:bg-muted/30">
                          <td className="p-3 font-mono text-xs text-muted-foreground">
                            {ev.eventDate.toISOString().split('T')[0]}
                          </td>
                          <td className="p-3 font-mono text-xs font-semibold text-primary">
                            <Link href={`/loans/${ev.loanId}`} className="hover:underline">
                              {ev.loanNo}
                            </Link>
                          </td>
                          <td className="p-3">
                            <Badge variant="outline" className="text-[10px]">
                              {ev.type}
                            </Badge>
                          </td>
                          <td className="p-3 text-xs text-muted-foreground">
                            {ev.reason || '—'}
                          </td>
                          <td className="p-3 text-right font-mono">
                            {formatNPR(ev.amount.toString())}
                          </td>
                          <td className="p-3 text-right font-mono font-medium">
                            {formatNPR(ev.principalAfter.toString())}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Tab: Fines */}
      {tab === 'fines' && (
        <Card>
          <CardHeader className="p-4 border-b">
            <CardTitle className="text-base">Fine History & Status</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="border-b text-xs text-muted-foreground uppercase bg-muted/40">
                <tr>
                  <th className="p-3">Type</th>
                  <th className="p-3">For Month / Levy Detail</th>
                  <th className="p-3">Posted Date</th>
                  <th className="p-3 text-right">Fine Amount</th>
                  <th className="p-3 text-right">Paid</th>
                  <th className="p-3 text-right">Waived</th>
                  <th className="p-3 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {member.fines.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-4 text-center text-muted-foreground">
                      No fines recorded.
                    </td>
                  </tr>
                ) : (
                  member.fines.map((f) => {
                    const due = f.contributionDue;
                    const monthLabel = due
                      ? `${bsMonthName(due.bsMonth)} ${due.bsYear} BS`
                      : 'Opening / Unlinked';
                    const levyInfo = due
                      ? `Levy: ${formatNPR(due.amount.toString())} (Paid: ${formatNPR(due.paidAmount.toString())})`
                      : f.type === 'LOAN_INTEREST'
                      ? 'Loan interest period'
                      : 'Historical fine';
                    const fineHref = due
                      ? `/fines?memberId=${member.id}&bsYear=${due.bsYear}&bsMonth=${due.bsMonth}&fineId=${f.id}`
                      : `/fines?memberId=${member.id}&fineId=${f.id}`;

                    return (
                      <tr key={f.id} className="hover:bg-muted/30">
                        <td className="p-3 font-medium">
                          <Link href={fineHref} className="hover:underline text-primary">
                            {f.type}
                          </Link>
                        </td>
                        <td className="p-3 text-xs">
                          <div className="font-semibold">{monthLabel}</div>
                          <div className="text-[11px] text-muted-foreground">{levyInfo}</div>
                        </td>
                        <td className="p-3 text-muted-foreground">
                          {f.postedOn.toISOString().split('T')[0]}
                        </td>
                        <td className="p-3 text-right font-mono">{formatNPR(f.amount.toString())}</td>
                        <td className="p-3 text-right font-mono text-emerald-600">
                          {formatNPR(f.paidAmount.toString())}
                        </td>
                        <td className="p-3 text-right font-mono text-muted-foreground">
                          <div>{formatNPR(f.waivedAmount.toString())}</div>
                          {f.waiveReason && (
                            <div className="text-[10px] text-muted-foreground">{f.waiveReason}</div>
                          )}
                        </td>
                        <td className="p-3 text-center">
                          <Badge variant="outline" className="text-[10px]">
                            {f.status}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Tab: Statement */}
      {tab === 'statement' && (
        <MemberStatement
          todayAd={todayAd}
          member={{
            id: member.id,
            memberNo: member.memberNo,
            fullName: member.fullName,
            memberClass: member.memberClass,
            status: member.status,
            phone: member.phone,
            altPhone: member.altPhone,
            email: member.email,
            permanentAddress: member.permanentAddress,
            currentAddress: member.currentAddress,
            idNumber: member.idNumber,
            nomineeName: member.nomineeName,
            nomineeRelation: member.nomineeRelation,
            nomineePhone: member.nomineePhone,
            joinDate: member.joinDate.toISOString().split('T')[0],
            joinBsYear: member.joinBsYear,
            joinBsMonth: member.joinBsMonth,
            monthlyAmount: member.monthlyAmount.toString(),
            advanceBalance: member.advanceBalance.toString(),
            totalDeposited: member.totalDeposited.toString(),
            pendingContribution: member.pendingContribution.toString(),
            pendingFinesTotal: member.pendingFinesContribution
              .plus(member.pendingFinesLoan)
              .toString(),
            totalLoanPrincipal: member.totalLoanPrincipal.toString(),
          }}
          dues={member.dues.map((d) => ({
            id: d.id,
            bsYear: d.bsYear,
            bsMonth: d.bsMonth,
            monthStart: d.monthStart.toISOString().split('T')[0],
            amount: d.amount.toString(),
            paidAmount: d.paidAmount.toString(),
            status: d.status,
          }))}
          fines={member.fines.map((f) => ({
            id: f.id,
            type: f.type,
            amount: f.amount.toString(),
            paidAmount: f.paidAmount.toString(),
            waivedAmount: f.waivedAmount.toString(),
            status: f.status,
            postedOn: f.postedOn.toISOString().split('T')[0],
            waiveReason: f.waiveReason,
            monthLabel: f.contributionDue
              ? `${bsMonthName(f.contributionDue.bsMonth)} ${f.contributionDue.bsYear} BS`
              : f.type === 'LOAN_INTEREST'
              ? 'Loan interest period'
              : 'Opening / Unlinked',
          }))}
          loans={member.loans.map((l) => {
            const unpaidInt = l.periods.reduce((sum, p) => {
              const unp = Number(p.accrued) - Number(p.paid) - Number(p.capitalised);
              return sum + (unp > 0 ? unp : 0);
            }, 0);
            return {
              id: l.id,
              loanNo: l.loanNo,
              amount: l.amount.toString(),
              principalOutstanding: l.principalOutstanding.toString(),
              rateAtStart: l.rateAtStart.toString(),
              purpose: l.purpose,
              disbursedOn: l.disbursedOn ? l.disbursedOn.toISOString().split('T')[0] : null,
              closedOn: l.closedOn ? l.closedOn.toISOString().split('T')[0] : null,
              status: l.status,
              guarantors: l.guarantors.map(
                (g) => `${g.member.fullName} (${g.member.memberNo})`
              ),
              unpaidInterest: unpaidInt.toFixed(2),
              events: l.events.map((ev) => ({
                id: ev.id,
                type: ev.type,
                amount: ev.amount.toString(),
                eventDate: ev.eventDate.toISOString().split('T')[0],
                principalAfter: ev.principalAfter.toString(),
                reason: ev.reason,
              })),
            };
          })}
          payments={member.payments.map((p) => ({
            id: p.id,
            receiptNo: p.receiptNo,
            kind: p.kind,
            amount: p.amount.toString(),
            method: p.method,
            paymentDate: p.paymentDate.toISOString().split('T')[0],
            status: p.status,
            note: p.note,
          }))}
        />
      )}
    </div>
  );
}
