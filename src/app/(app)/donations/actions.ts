'use server';

import { prisma } from '@/server/db';
import { requireRole } from '@/server/auth/rbac';
import { auditLog } from '@/server/audit';
import { revalidatePath } from 'next/cache';
import { Role } from '@prisma/client';
import Decimal from 'decimal.js';

export async function createDonationAction(params: {
  title: string;
  description?: string;
}) {
  const user = await requireRole(Role.ADMIN, Role.TREASURER, Role.HELPER);
  const title = params.title.trim();
  const description = params.description?.trim() || null;

  if (!title) {
    return { error: 'Donation title is required.' };
  }

  try {
    const donation = await prisma.donation.create({
      data: {
        title,
        description,
        createdById: user.id,
      },
    });

    await auditLog({
      userId: user.id,
      action: 'CREATE_DONATION',
      entity: 'Donation',
      entityId: donation.id,
      after: {
        title: donation.title,
        description: donation.description,
        createdBy: { id: user.id, name: user.name, role: user.role },
      },
    });

    revalidatePath('/donations');
    return { success: true, donationId: donation.id };
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function addDonationEntryAction(params: {
  donationId: string;
  memberId?: string | null;
  donorName: string;
  contactNumber?: string;
  amount: number;
  remarks?: string;
}) {
  const user = await requireRole(Role.ADMIN, Role.TREASURER, Role.HELPER);

  const donorName = params.donorName.trim();
  const contactNumber = params.contactNumber?.trim() || null;
  const remarks = params.remarks?.trim() || null;

  if (!params.donationId) {
    return { error: 'Please select a donation first.' };
  }
  if (!donorName) {
    return { error: 'Donor name is required.' };
  }
  if (!params.amount || params.amount <= 0 || Number.isNaN(params.amount)) {
    return { error: 'Contributed amount must be greater than 0.' };
  }

  try {
    const donation = await prisma.donation.findUnique({
      where: { id: params.donationId },
      select: { id: true, title: true },
    });

    if (!donation) {
      return { error: 'Donation record not found.' };
    }

    const entry = await prisma.donationEntry.create({
      data: {
        donationId: params.donationId,
        memberId: params.memberId || null,
        donorName,
        contactNumber,
        amount: new Decimal(params.amount),
        remarks,
        recordedById: user.id,
      },
    });

    await auditLog({
      userId: user.id,
      action: 'ADD_DONATION_ENTRY',
      entity: 'DonationEntry',
      entityId: entry.id,
      after: {
        donationId: donation.id,
        donationTitle: donation.title,
        memberId: entry.memberId,
        donorName: entry.donorName,
        contactNumber: entry.contactNumber,
        amount: entry.amount.toString(),
        remarks: entry.remarks,
        recordedBy: { id: user.id, name: user.name, role: user.role },
      },
    });

    revalidatePath('/donations');
    return { success: true, entryId: entry.id };
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
