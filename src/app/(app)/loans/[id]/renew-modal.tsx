'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from '@/components/ui/card';
import { NepaliDatePicker } from '@/components/ui/nepali-date-picker';
import { formatNPR } from '@/lib/format';
import { renewLoanAction } from './actions';
import { RefreshCw, X, AlertCircle } from 'lucide-react';

export function RenewLoanModal({
  loanId,
  loanNo,
  principalOutstanding,
  nextRenewalLabel,
}: {
  loanId: string;
  loanNo: string;
  principalOutstanding: number;
  nextRenewalLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [renewalDate, setRenewalDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onePercent = Math.round(principalOutstanding * 0.01 * 100) / 100;
  const serviceCharge = Math.max(onePercent, 500);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await renewLoanAction({
        loanId,
        renewalDate,
        reason,
      });
      if (res?.error) {
        setError(res.error);
      } else {
        setOpen(false);
        window.location.reload();
      }
    } catch {
      setError('Failed to renew loan.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-9 text-xs border-blue-300 text-blue-700 hover:bg-blue-50 gap-1.5"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        Renew Loan (Annual)
      </Button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <Card className="w-full max-w-md bg-card shadow-2xl overflow-visible my-auto">
            <CardHeader className="flex flex-row items-center justify-between border-b p-4">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-blue-600" />
                  Annual Loan Renewal — {loanNo}
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Scheduled renewal due: {nextRenewalLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded hover:bg-muted text-muted-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </CardHeader>

            <form onSubmit={handleSubmit}>
              <CardContent className="p-4 space-y-4 text-sm overflow-visible">
                {error && (
                  <div className="rounded bg-destructive/10 p-3 text-destructive text-xs flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="rounded-md border bg-blue-50/50 dark:bg-blue-950/20 p-3 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Principal Outstanding:</span>
                    <span className="font-mono font-semibold">{formatNPR(principalOutstanding)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">1% of Principal:</span>
                    <span className="font-mono">{formatNPR(onePercent)}</span>
                  </div>
                  <div className="flex justify-between border-t pt-1.5 font-semibold text-blue-700 dark:text-blue-300">
                    <span>Renewal Service Charge (1% or min NPR 500):</span>
                    <span className="font-mono text-sm">{formatNPR(serviceCharge)}</span>
                  </div>
                </div>

                <div className="relative z-30">
                  <NepaliDatePicker
                    name="renewalDate"
                    label="Renewal Date (BS)"
                    value={renewalDate}
                    onChange={(iso) => setRenewalDate(iso)}
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold">Remarks (Optional)</label>
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Annual renewal FY 2083/84"
                    className="h-9 w-full rounded border bg-background px-3 text-sm"
                  />
                </div>
              </CardContent>

              <CardFooter className="border-t p-4 flex justify-end gap-2 bg-muted/10">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setOpen(false)}
                  disabled={loading}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={loading}
                  className="bg-blue-600 hover:bg-blue-700"
                >
                  {loading ? 'Renewing...' : `Confirm Renewal (${formatNPR(serviceCharge)})`}
                </Button>
              </CardFooter>
            </form>
          </Card>
        </div>
      )}
    </>
  );
}
