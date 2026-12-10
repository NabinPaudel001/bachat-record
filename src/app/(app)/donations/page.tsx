import { prisma } from '@/server/db';
import { requireRole } from '@/server/auth/rbac';
import { Role } from '@prisma/client';
import Decimal from 'decimal.js';
import { DonationBoard, DonationCampaignItem } from './donation-board';

export const runtime = 'nodejs';

export default async function DonationsPage() {
  await requireRole(Role.ADMIN, Role.TREASURER, Role.HELPER);

  const [donationsRaw, members, users] = await Promise.all([
    prisma.donation.findMany({
      include: {
        entries: {
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.member.findMany({
      select: {
        id: true,
        memberNo: true,
        fullName: true,
        phone: true,
      },
      orderBy: { memberNo: 'asc' },
    }),
    prisma.user.findMany({
      select: { id: true, name: true, role: true },
    }),
  ]);

  const userMap = new Map(users.map((u) => [u.id, u]));

  const donations: DonationCampaignItem[] = donationsRaw.map((d) => {
    const creator = userMap.get(d.createdById);
    const total = d.entries.reduce(
      (sum, e) => sum.plus(new Decimal(e.amount.toString())),
      new Decimal(0)
    );

    return {
      id: d.id,
      title: d.title,
      description: d.description,
      createdByName: creator ? `${creator.name} (${creator.role})` : d.createdById,
      createdAt: d.createdAt.toISOString().split('T')[0],
      totalAmount: total.toFixed(2),
      entries: d.entries.map((e) => {
        const recorder = userMap.get(e.recordedById);
        return {
          id: e.id,
          memberId: e.memberId,
          donorName: e.donorName,
          contactNumber: e.contactNumber,
          amount: e.amount.toString(),
          remarks: e.remarks,
          recordedByName: recorder ? `${recorder.name} (${recorder.role})` : e.recordedById,
          createdAt: e.createdAt.toISOString().replace('T', ' ').slice(0, 16),
        };
      }),
    };
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Donation Record</h1>
        <p className="text-sm text-muted-foreground">
          Independent donation tracker for group members and external contributors (does not affect main savings or ledger accounts)
        </p>
      </div>

      <DonationBoard donations={donations} members={members} />
    </div>
  );
}
