'use client';

import { useMemo, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { PrintButton } from '@/components/ui/print-button';
import {
  NepaliDatePicker,
  adToBsDate,
  bsToAdString,
  getTodayBS,
} from '@/components/ui/nepali-date-picker';
import { bsMonthName, formatNPR } from '@/lib/format';

export interface StatementMemberInfo {
  id: string;
  memberNo: string;
  fullName: string;
  memberClass: string;
  status: string;
  phone: string;
  altPhone: string | null;
  email: string | null;
  permanentAddress: string;
  currentAddress: string | null;
  idNumber: string | null;
  nomineeName: string | null;
  nomineeRelation: string | null;
  nomineePhone: string | null;
  joinDate: string; // YYYY-MM-DD
  joinBsYear: number;
  joinBsMonth: number;
  monthlyAmount: string;
  advanceBalance: string;
  totalDeposited: string;
  pendingContribution: string;
  pendingFinesTotal: string;
  totalLoanPrincipal: string;
}

export interface StatementDueItem {
  id: string;
  bsYear: number;
  bsMonth: number;
  monthStart: string; // YYYY-MM-DD
  amount: string;
  paidAmount: string;
  status: string;
}

export interface StatementFineItem {
  id: string;
  type: string;
  amount: string;
  paidAmount: string;
  waivedAmount: string;
  status: string;
  postedOn: string; // YYYY-MM-DD
  waiveReason: string | null;
  monthLabel: string;
}

export interface StatementLoanEventItem {
  id: string;
  type: string;
  amount: string;
  eventDate: string; // YYYY-MM-DD
  principalAfter: string;
  reason: string | null;
}

export interface StatementLoanItem {
  id: string;
  loanNo: string;
  amount: string;
  principalOutstanding: string;
  rateAtStart: string;
  purpose: string | null;
  disbursedOn: string | null; // YYYY-MM-DD
  closedOn: string | null; // YYYY-MM-DD
  status: string;
  guarantors: string[];
  unpaidInterest: string;
  events: StatementLoanEventItem[];
}

export interface StatementPaymentItem {
  id: string;
  receiptNo: string;
  kind: string;
  amount: string;
  method: string;
  paymentDate: string; // YYYY-MM-DD
  status: string;
  note: string | null;
}

interface MemberStatementProps {
  member: StatementMemberInfo;
  dues: StatementDueItem[];
  fines: StatementFineItem[];
  loans: StatementLoanItem[];
  payments: StatementPaymentItem[];
  todayAd: string;
}

function formatAdWithBs(adStr: string): string {
  if (!adStr) return '—';
  const bs = adToBsDate(adStr);
  if (!bs) return adStr;
  const bsPart = `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')} BS`;
  return `${bsPart} (${adStr})`;
}

export function MemberStatement({
  member,
  dues,
  fines,
  loans,
  payments,
  todayAd,
}: MemberStatementProps) {
  const defaultFrom = member.joinDate <= todayAd ? member.joinDate : todayAd;
  const [fromDate, setFromDate] = useState<string>(defaultFrom);
  const [toDate, setToDate] = useState<string>(todayAd);

  const isInvalidRange = Boolean(fromDate && toDate && fromDate > toDate);

  const applyPreset = (preset: 'all' | 'this-year' | 'last-3m' | 'this-month') => {
    const bsNow = getTodayBS();
    if (preset === 'all') {
      setFromDate(defaultFrom);
      setToDate(todayAd);
    } else if (preset === 'this-year') {
      const startAd = bsToAdString(bsNow.year, 1, 1);
      setFromDate(startAd || defaultFrom);
      setToDate(todayAd);
    } else if (preset === 'this-month') {
      const startAd = bsToAdString(bsNow.year, bsNow.month, 1);
      setFromDate(startAd || defaultFrom);
      setToDate(todayAd);
    } else if (preset === 'last-3m') {
      const d = new Date(`${todayAd}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 90);
      setFromDate(d.toISOString().split('T')[0]);
      setToDate(todayAd);
    }
  };

  const inRange = (dateStr: string | null | undefined) => {
    if (!dateStr || isInvalidRange) return false;
    if (fromDate && dateStr < fromDate) return false;
    if (toDate && dateStr > toDate) return false;
    return true;
  };

  const filteredDues = useMemo(
    () =>
      dues
        .filter((d) => inRange(d.monthStart))
        .sort((a, b) => (a.bsYear !== b.bsYear ? a.bsYear - b.bsYear : a.bsMonth - b.bsMonth)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dues, fromDate, toDate, isInvalidRange]
  );

  const filteredPayments = useMemo(
    () =>
      payments
        .filter((p) => inRange(p.paymentDate))
        .sort((a, b) => a.paymentDate.localeCompare(b.paymentDate)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [payments, fromDate, toDate, isInvalidRange]
  );

  const filteredFines = useMemo(
    () =>
      fines
        .filter((f) => inRange(f.postedOn))
        .sort((a, b) => a.postedOn.localeCompare(b.postedOn)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fines, fromDate, toDate, isInvalidRange]
  );

  const filteredLoans = useMemo(() => {
    if (isInvalidRange) return [];
    return loans.filter((l) => {
      const hasEventInRange = l.events.some((ev) => inRange(ev.eventDate));
      if (hasEventInRange) return true;
      if (!l.disbursedOn) return l.status === 'PENDING_APPROVAL';
      const startsBeforeEnd = !toDate || l.disbursedOn <= toDate;
      const endsAfterStart = !fromDate || !l.closedOn || l.closedOn >= fromDate;
      return startsBeforeEnd && endsAfterStart;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loans, fromDate, toDate, isInvalidRange]);

  const filteredLoanEvents = useMemo(() => {
    if (isInvalidRange) return [];
    return loans
      .flatMap((l) =>
        l.events
          .filter((ev) => inRange(ev.eventDate))
          .map((ev) => ({ ...ev, loanNo: l.loanNo }))
      )
      .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loans, fromDate, toDate, isInvalidRange]);

  // Period Totals
  const duesTotals = useMemo(() => {
    return filteredDues.reduce(
      (acc, d) => {
        const amt = Number(d.amount);
        const paid = Number(d.paidAmount);
        acc.due += amt;
        acc.paid += paid;
        acc.owed += Math.max(0, amt - paid);
        return acc;
      },
      { due: 0, paid: 0, owed: 0 }
    );
  }, [filteredDues]);

  const paymentsTotal = useMemo(() => {
    return filteredPayments
      .filter((p) => p.status === 'POSTED')
      .reduce((sum, p) => sum + Number(p.amount), 0);
  }, [filteredPayments]);

  const finesTotals = useMemo(() => {
    return filteredFines.reduce(
      (acc, f) => {
        const amt = Number(f.amount);
        const paid = Number(f.paidAmount);
        const waived = Number(f.waivedAmount);
        acc.amount += amt;
        acc.paid += paid;
        acc.waived += waived;
        acc.balance += Math.max(0, amt - paid - waived);
        return acc;
      },
      { amount: 0, paid: 0, waived: 0, balance: 0 }
    );
  }, [filteredFines]);

  return (
    <div className="space-y-4">
      {/* Filter Controls (hidden when printing) */}
      <Card className="p-4 print:hidden no-print">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1 max-w-2xl">
            <NepaliDatePicker
              name="statementFrom"
              label="Statement From Date"
              value={fromDate}
              onChange={(ad) => setFromDate(ad)}
            />
            <NepaliDatePicker
              name="statementTo"
              label="Statement To Date"
              value={toDate}
              onChange={(ad) => setToDate(ad)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => applyPreset('all')}
              className="text-xs px-2.5 py-1.5 rounded border hover:bg-muted font-medium"
            >
              Since Join
            </button>
            <button
              type="button"
              onClick={() => applyPreset('this-year')}
              className="text-xs px-2.5 py-1.5 rounded border hover:bg-muted font-medium"
            >
              This BS Year
            </button>
            <button
              type="button"
              onClick={() => applyPreset('last-3m')}
              className="text-xs px-2.5 py-1.5 rounded border hover:bg-muted font-medium"
            >
              Last 90 Days
            </button>
            <button
              type="button"
              onClick={() => applyPreset('this-month')}
              className="text-xs px-2.5 py-1.5 rounded border hover:bg-muted font-medium"
            >
              This BS Month
            </button>
            <PrintButton label="Print Statement" />
          </div>
        </div>
        {isInvalidRange && (
          <p className="text-xs text-destructive font-medium mt-2">
            &ldquo;From Date&rdquo; cannot be after &ldquo;To Date&rdquo;. Please adjust the date range.
          </p>
        )}
      </Card>

      {/* Printable Statement Sheet */}
      <Card className="p-6 md:p-8 print:shadow-none print:border-none print:p-0 space-y-6 bg-white text-foreground">
        {/* 1. Official Header & Statement Period */}
        <div className="border-b-2 border-foreground/20 pb-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold tracking-tight">
              Magar Maitri Bachat Samuha
            </h2>
            <p className="text-sm font-semibold text-primary mt-0.5">
              Official Member Financial Statement
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              Generated from the immutable group ledger
            </p>
          </div>
          <div className="text-xs sm:text-right space-y-1 bg-muted/30 print:bg-transparent p-3 print:p-0 rounded border print:border-none">
            <div>
              <span className="text-muted-foreground font-medium">Statement Period From: </span>
              <span className="font-semibold font-mono">{formatAdWithBs(fromDate)}</span>
            </div>
            <div>
              <span className="text-muted-foreground font-medium">Statement Period To: </span>
              <span className="font-semibold font-mono">{formatAdWithBs(toDate)}</span>
            </div>
            <div>
              <span className="text-muted-foreground font-medium">Printed On: </span>
              <span className="font-mono">{formatAdWithBs(todayAd)}</span>
            </div>
          </div>
        </div>

        {/* 2. Definite Format Member Details at Top */}
        <div className="border rounded-md overflow-hidden">
          <div className="bg-muted/50 px-4 py-2 border-b text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Member Profile &amp; Account Details
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-x-6 p-4 text-xs gap-y-2.5">
            <div className="flex justify-between gap-2 border-b pb-1.5">
              <span className="text-muted-foreground">Member Name</span>
              <span className="font-bold text-right">{member.fullName}</span>
            </div>
            <div className="flex justify-between gap-2 border-b pb-1.5">
              <span className="text-muted-foreground">Member No</span>
              <span className="font-mono font-bold text-right">{member.memberNo}</span>
            </div>
            <div className="flex justify-between gap-2 border-b pb-1.5">
              <span className="text-muted-foreground">Class / Status</span>
              <span className="font-semibold text-right">
                {member.memberClass} • {member.status}
              </span>
            </div>

            <div className="flex justify-between gap-2 border-b pb-1.5">
              <span className="text-muted-foreground">Phone Number</span>
              <span className="font-mono font-medium text-right">
                {member.phone}
                {member.altPhone ? ` / ${member.altPhone}` : ''}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b pb-1.5">
              <span className="text-muted-foreground">Email</span>
              <span className="font-medium text-right">{member.email || '—'}</span>
            </div>
            <div className="flex justify-between gap-2 border-b pb-1.5">
              <span className="text-muted-foreground">Citizenship / ID No</span>
              <span className="font-mono font-medium text-right">
                {member.idNumber || '—'}
              </span>
            </div>

            <div className="flex justify-between gap-2 border-b pb-1.5">
              <span className="text-muted-foreground">Permanent Address</span>
              <span className="font-medium text-right">{member.permanentAddress}</span>
            </div>
            <div className="flex justify-between gap-2 border-b pb-1.5">
              <span className="text-muted-foreground">Current Address</span>
              <span className="font-medium text-right">{member.currentAddress || '—'}</span>
            </div>
            <div className="flex justify-between gap-2 border-b pb-1.5">
              <span className="text-muted-foreground">Joined Date</span>
              <span className="font-mono font-medium text-right">
                {member.joinBsYear}-{String(member.joinBsMonth).padStart(2, '0')} BS ({member.joinDate})
              </span>
            </div>

            <div className="flex justify-between gap-2 pb-1">
              <span className="text-muted-foreground">Monthly Installment</span>
              <span className="font-mono font-semibold text-right">
                {formatNPR(member.monthlyAmount)}
              </span>
            </div>
            <div className="flex justify-between gap-2 pb-1">
              <span className="text-muted-foreground">Nominee</span>
              <span className="font-medium text-right">
                {member.nomineeName
                  ? `${member.nomineeName} (${member.nomineeRelation ?? 'Nominee'})`
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2 pb-1">
              <span className="text-muted-foreground">Nominee Phone</span>
              <span className="font-mono font-medium text-right">
                {member.nomineePhone || '—'}
              </span>
            </div>
          </div>
        </div>

        {/* 3. Account Financial Snapshot */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <div className="border rounded p-3">
            <div className="text-muted-foreground">Total Deposited (Overall)</div>
            <div className="text-sm font-bold font-mono text-emerald-700 mt-1">
              {formatNPR(member.totalDeposited)}
            </div>
          </div>
          <div className="border rounded p-3">
            <div className="text-muted-foreground">Pending Contribution</div>
            <div className="text-sm font-bold font-mono text-rose-700 mt-1">
              {formatNPR(member.pendingContribution)}
            </div>
          </div>
          <div className="border rounded p-3">
            <div className="text-muted-foreground">Pending Fines</div>
            <div className="text-sm font-bold font-mono text-orange-700 mt-1">
              {formatNPR(member.pendingFinesTotal)}
            </div>
          </div>
          <div className="border rounded p-3">
            <div className="text-muted-foreground">Active Loan Principal</div>
            <div className="text-sm font-bold font-mono text-blue-700 mt-1">
              {formatNPR(member.totalLoanPrincipal)}
            </div>
          </div>
          <div className="border rounded p-3">
            <div className="text-muted-foreground">Advance Credit Balance</div>
            <div className="text-sm font-bold font-mono mt-1">
              {formatNPR(member.advanceBalance)}
            </div>
          </div>
        </div>

        {/* 4. Contributions Section */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold uppercase tracking-wide">
              1. Contributions ({filteredDues.length})
            </h3>
            <span className="text-xs text-muted-foreground font-mono">
              Period Paid: {formatNPR(duesTotals.paid)}
            </span>
          </div>
          <div className="border rounded-md overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="p-2.5">BS Month</th>
                  <th className="p-2.5">Month Start (AD)</th>
                  <th className="p-2.5 text-right">Due Amount</th>
                  <th className="p-2.5 text-right">Paid Amount</th>
                  <th className="p-2.5 text-right">Balance Owed</th>
                  <th className="p-2.5 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredDues.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-4 text-center text-muted-foreground">
                      No contribution dues in the selected date range.
                    </td>
                  </tr>
                ) : (
                  filteredDues.map((d) => {
                    const amt = Number(d.amount);
                    const paid = Number(d.paidAmount);
                    const owed = Math.max(0, amt - paid);
                    return (
                      <tr key={d.id}>
                        <td className="p-2.5 font-medium">
                          {d.bsYear} {bsMonthName(d.bsMonth)}
                        </td>
                        <td className="p-2.5 font-mono text-muted-foreground">{d.monthStart}</td>
                        <td className="p-2.5 text-right font-mono">{formatNPR(amt)}</td>
                        <td className="p-2.5 text-right font-mono text-emerald-700">
                          {formatNPR(paid)}
                        </td>
                        <td className="p-2.5 text-right font-mono text-rose-700">
                          {owed > 0 ? formatNPR(owed) : '—'}
                        </td>
                        <td className="p-2.5 text-center">
                          <Badge variant="outline" className="text-[10px]">
                            {d.status}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {filteredDues.length > 0 && (
                <tfoot className="bg-muted/30 border-t font-bold">
                  <tr>
                    <td colSpan={2} className="p-2.5">
                      Total (Selected Period)
                    </td>
                    <td className="p-2.5 text-right font-mono">{formatNPR(duesTotals.due)}</td>
                    <td className="p-2.5 text-right font-mono text-emerald-700">
                      {formatNPR(duesTotals.paid)}
                    </td>
                    <td className="p-2.5 text-right font-mono text-rose-700">
                      {formatNPR(duesTotals.owed)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>

        {/* 5. Fines Section */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold uppercase tracking-wide">
              2. Fines &amp; Waivers ({filteredFines.length})
            </h3>
            <span className="text-xs text-muted-foreground font-mono">
              Period Fines: {formatNPR(finesTotals.amount)}
            </span>
          </div>
          <div className="border rounded-md overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="p-2.5">Posted Date</th>
                  <th className="p-2.5">Type</th>
                  <th className="p-2.5">For Month / Detail</th>
                  <th className="p-2.5 text-right">Fine Amount</th>
                  <th className="p-2.5 text-right">Paid</th>
                  <th className="p-2.5 text-right">Waived</th>
                  <th className="p-2.5 text-right">Balance</th>
                  <th className="p-2.5 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredFines.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-4 text-center text-muted-foreground">
                      No fines recorded in the selected date range.
                    </td>
                  </tr>
                ) : (
                  filteredFines.map((f) => {
                    const amt = Number(f.amount);
                    const paid = Number(f.paidAmount);
                    const waived = Number(f.waivedAmount);
                    const bal = Math.max(0, amt - paid - waived);
                    return (
                      <tr key={f.id}>
                        <td className="p-2.5 font-mono text-muted-foreground">{f.postedOn}</td>
                        <td className="p-2.5 font-medium">{f.type}</td>
                        <td className="p-2.5">
                          <div>{f.monthLabel}</div>
                          {f.waiveReason && (
                            <div className="text-[10px] text-muted-foreground">
                              Waive note: {f.waiveReason}
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-right font-mono">{formatNPR(amt)}</td>
                        <td className="p-2.5 text-right font-mono text-emerald-700">
                          {formatNPR(paid)}
                        </td>
                        <td className="p-2.5 text-right font-mono text-muted-foreground">
                          {formatNPR(waived)}
                        </td>
                        <td className="p-2.5 text-right font-mono text-rose-700">
                          {bal > 0 ? formatNPR(bal) : '—'}
                        </td>
                        <td className="p-2.5 text-center">
                          <Badge variant="outline" className="text-[10px]">
                            {f.status}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {filteredFines.length > 0 && (
                <tfoot className="bg-muted/30 border-t font-bold">
                  <tr>
                    <td colSpan={3} className="p-2.5">
                      Total (Selected Period)
                    </td>
                    <td className="p-2.5 text-right font-mono">{formatNPR(finesTotals.amount)}</td>
                    <td className="p-2.5 text-right font-mono text-emerald-700">
                      {formatNPR(finesTotals.paid)}
                    </td>
                    <td className="p-2.5 text-right font-mono text-muted-foreground">
                      {formatNPR(finesTotals.waived)}
                    </td>
                    <td className="p-2.5 text-right font-mono text-rose-700">
                      {formatNPR(finesTotals.balance)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>

        {/* 6. Loans & Loan Events Section */}
        <div className="space-y-3">
          <h3 className="text-sm font-bold uppercase tracking-wide">
            3. Loans Summary ({filteredLoans.length})
          </h3>
          <div className="border rounded-md overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="p-2.5">Loan No</th>
                  <th className="p-2.5">Disbursed On</th>
                  <th className="p-2.5">Purpose</th>
                  <th className="p-2.5 text-right">Original Amount</th>
                  <th className="p-2.5 text-right">Principal Outstanding</th>
                  <th className="p-2.5 text-right">Rate</th>
                  <th className="p-2.5 text-right">Unpaid Interest</th>
                  <th className="p-2.5 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredLoans.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-4 text-center text-muted-foreground">
                      No loans active or disbursed in the selected date range.
                    </td>
                  </tr>
                ) : (
                  filteredLoans.map((l) => (
                    <tr key={l.id}>
                      <td className="p-2.5 font-mono font-semibold">{l.loanNo}</td>
                      <td className="p-2.5 font-mono text-muted-foreground">
                        {l.disbursedOn || 'Pending Approval'}
                      </td>
                      <td className="p-2.5">{l.purpose || '—'}</td>
                      <td className="p-2.5 text-right font-mono">{formatNPR(l.amount)}</td>
                      <td className="p-2.5 text-right font-mono font-bold text-blue-700">
                        {formatNPR(l.principalOutstanding)}
                      </td>
                      <td className="p-2.5 text-right font-mono">
                        {Number(l.rateAtStart).toFixed(2)}%
                      </td>
                      <td className="p-2.5 text-right font-mono text-amber-700">
                        {Number(l.unpaidInterest) > 0 ? formatNPR(l.unpaidInterest) : '—'}
                      </td>
                      <td className="p-2.5 text-center">
                        <Badge variant="outline" className="text-[10px]">
                          {l.status}
                        </Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {filteredLoanEvents.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold uppercase text-muted-foreground">
                Loan Transactions in Period ({filteredLoanEvents.length})
              </h4>
              <div className="border rounded-md overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-muted/40 border-b text-[11px] uppercase text-muted-foreground">
                    <tr>
                      <th className="p-2">Date</th>
                      <th className="p-2">Loan No</th>
                      <th className="p-2">Event</th>
                      <th className="p-2">Note / Reason</th>
                      <th className="p-2 text-right">Amount</th>
                      <th className="p-2 text-right">Principal After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredLoanEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="p-2 font-mono text-muted-foreground">{ev.eventDate}</td>
                        <td className="p-2 font-mono font-semibold">{ev.loanNo}</td>
                        <td className="p-2">{ev.type}</td>
                        <td className="p-2 text-muted-foreground">{ev.reason || '—'}</td>
                        <td className="p-2 text-right font-mono">{formatNPR(ev.amount)}</td>
                        <td className="p-2 text-right font-mono font-medium">
                          {formatNPR(ev.principalAfter)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* 7. Payment Receipts Section */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold uppercase tracking-wide">
              4. Payment Receipts ({filteredPayments.length})
            </h3>
            <span className="text-xs text-muted-foreground font-mono">
              Total Posted Receipts: {formatNPR(paymentsTotal)}
            </span>
          </div>
          <div className="border rounded-md overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="p-2.5">Payment Date</th>
                  <th className="p-2.5">Receipt No</th>
                  <th className="p-2.5">Kind</th>
                  <th className="p-2.5">Method</th>
                  <th className="p-2.5">Note</th>
                  <th className="p-2.5 text-center">Status</th>
                  <th className="p-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredPayments.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-4 text-center text-muted-foreground">
                      No payment receipts recorded in the selected date range.
                    </td>
                  </tr>
                ) : (
                  filteredPayments.map((p) => (
                    <tr key={p.id}>
                      <td className="p-2.5 font-mono text-muted-foreground">{p.paymentDate}</td>
                      <td className="p-2.5 font-mono font-semibold">{p.receiptNo}</td>
                      <td className="p-2.5">{p.kind}</td>
                      <td className="p-2.5">{p.method}</td>
                      <td className="p-2.5 text-muted-foreground">{p.note || '—'}</td>
                      <td className="p-2.5 text-center">
                        <Badge variant="outline" className="text-[10px]">
                          {p.status}
                        </Badge>
                      </td>
                      <td className="p-2.5 text-right font-mono font-medium">
                        {formatNPR(p.amount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filteredPayments.length > 0 && (
                <tfoot className="bg-muted/30 border-t font-bold">
                  <tr>
                    <td colSpan={6} className="p-2.5">
                      Total Posted Receipts (Selected Period)
                    </td>
                    <td className="p-2.5 text-right font-mono text-emerald-700">
                      {formatNPR(paymentsTotal)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>

        {/* 8. Official Footer & Signatures */}
        <div className="border-t pt-6 mt-6 grid grid-cols-2 gap-8 text-xs">
          <div>
            <div className="h-10 border-b border-dashed border-muted-foreground/50 mb-1.5" />
            <p className="font-semibold">Treasurer / Authorized Signatory</p>
            <p className="text-muted-foreground">Magar Maitri Bachat Samuha</p>
          </div>
          <div>
            <div className="h-10 border-b border-dashed border-muted-foreground/50 mb-1.5" />
            <p className="font-semibold">Member Signature</p>
            <p className="text-muted-foreground">
              {member.fullName} ({member.memberNo})
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}
