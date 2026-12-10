import { prisma } from '@/server/db';
import { requireRole } from '@/server/auth/rbac';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Role } from '@prisma/client';

export const runtime = 'nodejs';

export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<{ entity?: string }>;
}) {
  await requireRole(Role.ADMIN);
  const { entity } = await searchParams;

  const [logs, users] = await Promise.all([
    prisma.auditLog.findMany({
      where: entity ? { entity } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 150,
    }),
    prisma.user.findMany({
      select: { id: true, name: true, email: true, role: true },
    }),
  ]);

  const userMap = new Map(users.map((u) => [u.id, u]));
  const entities = [
    'Payment',
    'Fine',
    'Loan',
    'Member',
    'Donation',
    'DonationEntry',
    'Expense',
    'OtherIncome',
    'OtherAsset',
    'Journal',
    'Distribution',
    'Investment',
    'Setting',
    'RateHistory',
    'User',
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Security & Audit Log</h1>
          <p className="text-sm text-muted-foreground">
            Immutable audit record of all financial mutations, approvals, fine waivers, and user activities
          </p>
        </div>

        <form method="GET" className="flex items-center gap-2">
          <select
            name="entity"
            defaultValue={entity ?? ''}
            className="h-9 rounded border bg-background px-3 text-xs"
          >
            <option value="">All Entities</option>
            {entities.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="h-9 rounded bg-secondary px-3 text-xs font-medium hover:bg-secondary/80"
          >
            Filter
          </button>
        </form>
      </div>

      <Card>
        <CardHeader className="p-4 border-b">
          <CardTitle className="text-sm font-semibold">Activity Trail ({logs.length} entries)</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/40 border-b uppercase text-muted-foreground">
              <tr>
                <th className="p-3">Timestamp</th>
                <th className="p-3">Action</th>
                <th className="p-3">Entity</th>
                <th className="p-3">Performed By</th>
                <th className="p-3">Entity ID</th>
                <th className="p-3">Snapshot Details</th>
              </tr>
            </thead>
            <tbody className="divide-y font-mono">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-muted-foreground font-sans">
                    No audit records found.
                  </td>
                </tr>
              ) : (
                logs.map((log) => {
                  const actor = userMap.get(log.userId);
                  return (
                    <tr key={log.id} className="hover:bg-muted/20">
                      <td className="p-3 text-muted-foreground whitespace-nowrap">
                        {log.createdAt.toISOString().replace('T', ' ').slice(0, 19)}
                      </td>
                      <td className="p-3 font-semibold text-primary whitespace-nowrap">{log.action}</td>
                      <td className="p-3">
                        <Badge variant="outline" className="text-[10px]">
                          {log.entity}
                        </Badge>
                      </td>
                      <td className="p-3 font-sans whitespace-nowrap">
                        {actor ? (
                          <div>
                            <span className="font-medium text-foreground">{actor.name}</span>
                            <span className="ml-1.5 text-[10px] text-muted-foreground uppercase">
                              ({actor.role})
                            </span>
                          </div>
                        ) : (
                          <span className="font-mono text-muted-foreground">{log.userId}</span>
                        )}
                      </td>
                      <td className="p-3 text-muted-foreground truncate max-w-[120px]">
                        {log.entityId || '—'}
                      </td>
                      <td className="p-3 text-xs max-w-[360px] truncate text-muted-foreground" title={log.after ? JSON.stringify(log.after) : ''}>
                        {log.after ? JSON.stringify(log.after) : '—'}
                      </td>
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
