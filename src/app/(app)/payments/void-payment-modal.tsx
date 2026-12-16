'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from '@/components/ui/card';
import { voidPaymentAction } from './actions';
import { formatNPR } from '@/lib/format';
import { RotateCcw, X } from 'lucide-react';

export function VoidPaymentModal({
  paymentId,
  receiptNo,
  memberName,
  amount,
  status,
}: {
  paymentId: string;
  receiptNo: string;
  memberName: string;
  amount: string;
  status: 'POSTED' | 'PENDING_APPROVAL' | 'VOIDED';
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('Accidental duplicate payment entry');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleVoid(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await voidPaymentAction({ paymentId, reason });
      if (res?.error) {
        setError(res.error);
      } else {
        setOpen(false);
        router.refresh();
      }
    } catch {
      setError('Failed to revert payment.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-7 px-2 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 inline-flex items-center gap-1"
      >
        <RotateCcw className="h-3 w-3" /> Revert
      </Button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 text-left">
          <Card className="w-full max-w-md bg-card shadow-xl">
            <CardHeader className="flex flex-row items-center justify-between border-b p-4">
              <CardTitle className="text-base">Revert Payment</CardTitle>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded hover:bg-muted"
              >
                <X className="h-5 w-5" />
              </button>
            </CardHeader>

            <form onSubmit={handleVoid}>
              <CardContent className="p-4 space-y-3 text-sm">
                {error && (
                  <div className="rounded bg-destructive/10 p-2.5 text-destructive text-xs">
                    {error}
                  </div>
                )}

                <div className="rounded border bg-muted/40 p-3 space-y-1 text-xs">
                  <div>
                    Receipt: <span className="font-mono font-semibold">{receiptNo}</span>
                  </div>
                  <div>
                    Member: <span className="font-semibold">{memberName}</span>
                  </div>
                  <div>
                    Amount: <span className="font-mono font-semibold">{formatNPR(amount)}</span>
                  </div>
                </div>

                <p className="text-xs text-amber-800 bg-amber-50 p-2.5 rounded border border-amber-200">
                  {status === 'POSTED'
                    ? 'This will undo all allocations (dues, fines, loan interest/principal, advance balance), post a reversal journal entry, and mark this payment as VOIDED.'
                    : 'This will cancel the pending payment and mark it as VOIDED.'}
                </p>

                <div className="space-y-1">
                  <label className="text-xs font-semibold">Reason for Reversal *</label>
                  <textarea
                    required
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full rounded border bg-background p-2 text-sm"
                  />
                </div>
              </CardContent>

              <CardFooter className="p-4 border-t flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setOpen(false)}
                  disabled={loading}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="destructive" disabled={loading}>
                  {loading ? 'Reverting...' : 'Confirm Revert'}
                </Button>
              </CardFooter>
            </form>
          </Card>
        </div>
      )}
    </>
  );
}
