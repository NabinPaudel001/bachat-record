import { PrismaClient, MemberStatus, LoanStatus, Role } from '@prisma/client';
import Decimal from 'decimal.js';
import { bsFromAd, todayNPT, todayBS } from '@/server/engines/bs';
import { calculateLoanServiceCharge, computeNextRenewalDate } from '@/server/engines/loans';
import { postJournal } from '@/server/services/ledgerService';
import { syncMemberDues, syncLoanInterest } from '@/server/services/syncService';
import { getBalanceSheet } from '@/server/services/reportService';

const prisma = new PrismaClient();

function adDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

async function main() {
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' } });
  if (!admin) throw new Error('No ADMIN user found');

  const nptToday = todayNPT();
  const bsToday = todayBS();
  console.log('=== System Date ===', nptToday.toISOString().slice(0, 10), bsToday);

  // 1. Delete all mutable non-journal business data
  console.log('Clearing existing non-journal records...');
  await prisma.$transaction([
    prisma.paymentAllocation.deleteMany({}),
    prisma.fine.deleteMany({}),
    prisma.contributionDue.deleteMany({}),
    prisma.payment.deleteMany({}),
    prisma.loanInterestPeriod.deleteMany({}),
    prisma.loanEvent.deleteMany({}),
    prisma.loanGuarantor.deleteMany({}),
    prisma.loanAccrual.deleteMany({}),
    prisma.loan.deleteMany({}),
    prisma.savingsAccrual.deleteMany({}),
    prisma.memberDocument.deleteMany({}),
    prisma.distributionLine.deleteMany({}),
    prisma.investmentValuation.deleteMany({}),
    prisma.investment.deleteMany({}),
    prisma.otherAsset.deleteMany({}),
    prisma.otherIncome.deleteMany({}),
    prisma.expense.deleteMany({}),
    prisma.member.deleteMany({}),
  ], { timeout: 30000 });

  // 2. Zero out all existing immutable ledger balances with ONE offsetting reset journal
  const existingAccounts = await prisma.account.findMany();
  const existingLines = await prisma.journalLine.findMany({ include: { account: true } });
  const netByCode = new Map<string, Decimal>();
  for (const line of existingLines) {
    const cur = netByCode.get(line.account.code) ?? new Decimal(0);
    netByCode.set(
      line.account.code,
      cur.plus(line.debit.toString()).minus(line.credit.toString())
    );
  }
  const resetLines: { accountCode: string; debit?: Decimal; credit?: Decimal }[] = [];
  for (const [code, net] of netByCode.entries()) {
    if (net.gt(0)) {
      resetLines.push({ accountCode: code, credit: net });
    } else if (net.lt(0)) {
      resetLines.push({ accountCode: code, debit: net.abs() });
    }
  }
  if (resetLines.length > 0) {
    await postJournal({
      date: adDate('2023-04-13'),
      description: 'Reset prior test ledger balances to zero before realistic seed',
      refType: 'RESET',
      createdById: admin.id,
      lines: resetLines,
    });
    console.log(`Posted ledger reset journal (${resetLines.length} lines).`);
  }

  // Ensure investment categories exist
  const cats = await prisma.investmentCategory.findMany();
  const catByName = new Map(cats.map((c) => [c.name, c.id]));
  const goldCatId = catByName.get('Gold');
  const silverCatId = catByName.get('Silver');
  const landCatId = catByName.get('Land');
  if (!goldCatId || !silverCatId || !landCatId) {
    throw new Error('Missing Gold/Silver/Land investment categories');
  }

  const acct4300 = existingAccounts.find((a) => a.code === '4300');

  // 3. Create 24 realistic active members (joined BS 2080-01 to 2081-01, saving NPR 2,500–4,000/mo)
  // 18 fully paid up; 6 have only 1–3 recent unpaid months (so pending contributions & fines are realistic!)
  const memberSpecs: {
    memberNo: string;
    fullName: string;
    joinIso: string;
    monthlyAmount: number;
    unpaidRecentMonths: number;
  }[] = [
    { memberNo: 'M-0001', fullName: 'Aarav Sharma', joinIso: '2023-04-14', monthlyAmount: 3000, unpaidRecentMonths: 0 },
    { memberNo: 'M-0002', fullName: 'Binita Thapa', joinIso: '2023-04-14', monthlyAmount: 3500, unpaidRecentMonths: 0 },
    { memberNo: 'M-0003', fullName: 'Chirag Gurung', joinIso: '2023-04-14', monthlyAmount: 4000, unpaidRecentMonths: 0 },
    { memberNo: 'M-0004', fullName: 'Deepa Rai', joinIso: '2023-04-14', monthlyAmount: 2500, unpaidRecentMonths: 0 },
    { memberNo: 'M-0005', fullName: 'Eshan Magar', joinIso: '2023-05-15', monthlyAmount: 3000, unpaidRecentMonths: 0 },
    { memberNo: 'M-0006', fullName: 'Firoz Tamang', joinIso: '2023-06-15', monthlyAmount: 2500, unpaidRecentMonths: 0 },
    { memberNo: 'M-0007', fullName: 'Gita Poudel', joinIso: '2023-07-17', monthlyAmount: 2000, unpaidRecentMonths: 2 },
    { memberNo: 'M-0008', fullName: 'Hari Adhikari', joinIso: '2023-07-17', monthlyAmount: 3000, unpaidRecentMonths: 0 },
    { memberNo: 'M-0009', fullName: 'Indira KC', joinIso: '2023-08-18', monthlyAmount: 2500, unpaidRecentMonths: 1 },
    { memberNo: 'M-0010', fullName: 'Jeevan Basnet', joinIso: '2023-09-18', monthlyAmount: 3000, unpaidRecentMonths: 0 },
    { memberNo: 'M-0011', fullName: 'Kamala Shrestha', joinIso: '2023-10-18', monthlyAmount: 2000, unpaidRecentMonths: 3 },
    { memberNo: 'M-0012', fullName: 'Laxman Oli', joinIso: '2023-11-17', monthlyAmount: 2500, unpaidRecentMonths: 0 },
    { memberNo: 'M-0013', fullName: 'Maya Khadka', joinIso: '2023-12-16', monthlyAmount: 3000, unpaidRecentMonths: 0 },
    { memberNo: 'M-0014', fullName: 'Nabin Bista', joinIso: '2024-01-15', monthlyAmount: 2500, unpaidRecentMonths: 0 },
    { memberNo: 'M-0015', fullName: 'Om Prakash Joshi', joinIso: '2023-04-14', monthlyAmount: 3000, unpaidRecentMonths: 2 },
    { memberNo: 'M-0016', fullName: 'Pooja Maharjan', joinIso: '2023-04-14', monthlyAmount: 3500, unpaidRecentMonths: 0 },
    { memberNo: 'M-0017', fullName: 'Ramesh Bhattarai', joinIso: '2023-06-15', monthlyAmount: 4000, unpaidRecentMonths: 0 },
    { memberNo: 'M-0018', fullName: 'Sita Neupane', joinIso: '2023-08-18', monthlyAmount: 2500, unpaidRecentMonths: 0 },
    { memberNo: 'M-0019', fullName: 'Tek Bahadur Pun', joinIso: '2023-10-18', monthlyAmount: 3000, unpaidRecentMonths: 1 },
    { memberNo: 'M-0020', fullName: 'Usha Karki', joinIso: '2024-01-15', monthlyAmount: 2500, unpaidRecentMonths: 0 },
    { memberNo: 'M-0021', fullName: 'Bikash Subedi', joinIso: '2024-02-13', monthlyAmount: 3000, unpaidRecentMonths: 0 },
    { memberNo: 'M-0022', fullName: 'Anita Pandey', joinIso: '2024-03-14', monthlyAmount: 2500, unpaidRecentMonths: 0 },
    { memberNo: 'M-0023', fullName: 'Suman Regmi', joinIso: '2024-04-13', monthlyAmount: 2000, unpaidRecentMonths: 1 },
    { memberNo: 'M-0024', fullName: 'Kiran Dahal', joinIso: '2023-05-15', monthlyAmount: 3500, unpaidRecentMonths: 0 },
  ];

  const memberMap = new Map<string, { id: string; fullName: string; unpaidRecentMonths: number }>();
  for (let i = 0; i < memberSpecs.length; i++) {
    const spec = memberSpecs[i]!;
    const joinDate = adDate(spec.joinIso);
    const bs = bsFromAd(joinDate);
    const m = await prisma.member.create({
      data: {
        memberNo: spec.memberNo,
        fullName: spec.fullName,
        phone: `984100${String(i + 1).padStart(4, '0')}`,
        permanentAddress: 'Kathmandu, Nepal',
        joinDate,
        joinBsYear: bs.year,
        joinBsMonth: bs.month,
        monthlyAmount: new Decimal(spec.monthlyAmount),
        status: MemberStatus.ACTIVE,
      },
    });
    memberMap.set(spec.memberNo, { id: m.id, fullName: m.fullName, unpaidRecentMonths: spec.unpaidRecentMonths });
  }
  console.log(`Created ${memberMap.size} members.`);

  // 4. Generate all contribution dues up to today
  const dueSync = await syncMemberDues();
  console.log('syncMemberDues:', dueSync);

  // 5. Mark older dues PAID (leaving only `unpaidRecentMonths` pending) and post ONE consolidated deposit journal per member
  // Also delete auto-generated fines for months that are now paid!
  let receiptSeq = 1;
  let totalDepositsPosted = new Decimal(0);
  const duesPaidIds: string[] = [];

  for (const spec of memberSpecs) {
    const mem = memberMap.get(spec.memberNo)!;
    const allDues = await prisma.contributionDue.findMany({
      where: { memberId: mem.id },
      orderBy: [{ bsYear: 'desc' }, { bsMonth: 'desc' }],
    });
    const toPay = allDues.slice(spec.unpaidRecentMonths);
    if (toPay.length === 0) continue;

    let sumPaid = new Decimal(0);
    for (const d of toPay) {
      sumPaid = sumPaid.plus(d.amount.toString());
      duesPaidIds.push(d.id);
    }

    const journal = await postJournal({
      date: adDate('2026-12-01'),
      description: `Historical Member Savings Deposits - ${spec.memberNo} (${spec.fullName}, ${toPay.length} months)`,
      refType: 'PAYMENT',
      createdById: admin.id,
      lines: [
        { accountCode: '1000', debit: sumPaid, memberId: mem.id },
        { accountCode: '2000', credit: sumPaid, memberId: mem.id },
      ],
    });

    await prisma.payment.create({
      data: {
        receiptNo: `REC-${String(receiptSeq++).padStart(4, '0')}`,
        memberId: mem.id,
        kind: 'CONTRIBUTION',
        amount: sumPaid,
        method: 'BANK',
        paymentDate: adDate('2026-12-01'),
        status: 'POSTED',
        idempotencyKey: `real-contrib-${spec.memberNo}`,
        note: `Savings deposits for ${toPay.length} months`,
        enteredById: admin.id,
        approvedById: admin.id,
        journalId: journal.id,
      },
    });

    await prisma.contributionDue.updateMany({
      where: { id: { in: toPay.map((d) => d.id) } },
      data: { status: 'PAID' },
    });
    // Set paidAmount = amount for each paid due via raw SQL (fast, single query per member)
    await prisma.$executeRaw`UPDATE "ContributionDue" SET "paidAmount" = "amount" WHERE "memberId" = ${mem.id} AND "status" = 'PAID'`;

    totalDepositsPosted = totalDepositsPosted.plus(sumPaid);
  }

  // Delete fines that belonged to dues which are paid on time
  if (duesPaidIds.length > 0) {
    const delFines = await prisma.fine.deleteMany({
      where: {
        type: 'CONTRIBUTION',
        contributionDueId: { in: duesPaidIds },
      },
    });
    console.log(`Cleared ${delFines.count} fines on paid-on-time dues.`);
  }
  console.log(`Total Deposits Posted: NPR ${totalDepositsPosted.toFixed(2)}`);

  // 6. Create realistic Investments: Land, Gold, Silver (with balanced Dr 1100 / Cr 1000 journals)
  const investmentsToCreate = [
    {
      categoryId: landCatId,
      name: 'Bhaktapur Residential Plot (4 Aana)',
      units: '4.0000',
      buyIso: '2025-05-15',
      cost: 800000,
      currentValue: 880000,
      notes: 'Group long-term land investment in Suryabinayak',
    },
    {
      categoryId: goldCatId,
      name: '24K Hallmarked Gold Biscuits (3 Tola)',
      units: '3.0000',
      buyIso: '2025-09-10',
      cost: 420000,
      currentValue: 465000,
      notes: 'Stored in group bank locker',
    },
    {
      categoryId: silverCatId,
      name: 'Fine Silver Bars (1.5 kg)',
      units: '1.5000',
      buyIso: '2026-02-12',
      cost: 180000,
      currentValue: 198000,
      notes: 'Diversified precious metal reserve',
    },
  ];

  for (const inv of investmentsToCreate) {
    const buyDate = adDate(inv.buyIso);
    await postJournal({
      date: buyDate,
      description: `Investment Purchase: ${inv.name}`,
      refType: 'INVESTMENT',
      createdById: admin.id,
      lines: [
        { accountCode: '1100', debit: new Decimal(inv.cost) },
        { accountCode: '1000', credit: new Decimal(inv.cost) },
      ],
    });
    await prisma.investment.create({
      data: {
        categoryId: inv.categoryId,
        name: inv.name,
        units: new Decimal(inv.units),
        buyDate,
        cost: new Decimal(inv.cost),
        currentValue: new Decimal(inv.currentValue),
        valuedOn: nptToday,
        status: 'ACTIVE',
        notes: inv.notes,
        valuations: {
          create: [
            { day: buyDate, value: new Decimal(inv.cost) },
            { day: nptToday, value: new Decimal(inv.currentValue) },
          ],
        },
      },
    });
  }
  console.log('Created 3 investments (Land 800k->880k, Gold 420k->465k, Silver 180k->198k).');

  // 7. Create a realistic OtherAsset
  await prisma.otherAsset.create({
    data: {
      name: 'Office Steel Safe & Meeting Furniture',
      acquiredOn: adDate('2024-04-14'),
      cost: new Decimal(25000),
      currentValue: new Decimal(20000),
      notes: 'Group meeting room asset',
    },
  });
  await postJournal({
    date: adDate('2024-04-14'),
    description: 'Asset Purchase: Office Steel Safe & Meeting Furniture',
    refType: 'ASSET',
    createdById: admin.id,
    lines: [
      { accountCode: '1300', debit: new Decimal(25000) },
      { accountCode: '1000', credit: new Decimal(25000) },
    ],
  });

  // 8. Create 9 realistic loans (total disbursed NPR 7,10,000, well below ~26L+ deposits!)
  // Includes loans taken 1 year ago, 6 months ago, 1 month ago, 1 week ago, and 5 days ago
  const guarantorsPool = ['M-0001', 'M-0002', 'M-0003', 'M-0004', 'M-0005', 'M-0006'].map(
    (no) => memberMap.get(no)!.id
  );

  const loanSpecs = [
    { loanNo: 'LN-0001', memberNo: 'M-0015', amount: 150000, disbursedIso: '2025-12-21', purpose: 'Grocery shop expansion (1 year ago)', paidInt: 15000, paidPrin: 0 },
    { loanNo: 'LN-0002', memberNo: 'M-0016', amount: 80000, disbursedIso: '2025-12-21', purpose: 'Agriculture inputs (1 year ago)', paidInt: 9000, paidPrin: 15000 },
    { loanNo: 'LN-0003', memberNo: 'M-0017', amount: 120000, disbursedIso: '2025-12-21', purpose: 'Home renovation (1 year ago)', paidInt: 0, paidPrin: 0 },
    { loanNo: 'LN-0004', memberNo: 'M-0018', amount: 100000, disbursedIso: '2026-06-21', purpose: 'Dairy business (6 months ago)', paidInt: 5000, paidPrin: 15000 },
    { loanNo: 'LN-0005', memberNo: 'M-0019', amount: 60000, disbursedIso: '2026-11-21', purpose: 'College tuition (1 month ago)', paidInt: 0, paidPrin: 0 },
    { loanNo: 'LN-0006', memberNo: 'M-0020', amount: 75000, disbursedIso: '2026-11-21', purpose: 'Tailoring machine (1 month ago)', paidInt: 0, paidPrin: 0 },
    { loanNo: 'LN-0007', memberNo: 'M-0021', amount: 45000, disbursedIso: '2026-12-14', purpose: 'Medical support (1 week ago)', paidInt: 0, paidPrin: 0 },
    { loanNo: 'LN-0008', memberNo: 'M-0022', amount: 50000, disbursedIso: '2026-12-14', purpose: 'Solar panel setup (1 week ago)', paidInt: 0, paidPrin: 0 },
    { loanNo: 'LN-0009', memberNo: 'M-0023', amount: 30000, disbursedIso: '2026-12-16', purpose: 'Emergency household (5 days ago)', paidInt: 0, paidPrin: 0 },
  ];

  const createdLoans: { id: string; loanNo: string; memberId: string; fullName: string; paidInt: number; paidPrin: number }[] = [];

  for (let i = 0; i < loanSpecs.length; i++) {
    const ls = loanSpecs[i]!;
    const mem = memberMap.get(ls.memberNo)!;
    const disbDate = adDate(ls.disbursedIso);
    const amt = new Decimal(ls.amount);
    const principalAfter = amt.minus(ls.paidPrin);
    const serviceCharge = calculateLoanServiceCharge(amt);
    const nextRenewalOn = computeNextRenewalDate(disbDate);

    const gIds = [
      guarantorsPool[i % guarantorsPool.length]!,
      guarantorsPool[(i + 1) % guarantorsPool.length]!,
      guarantorsPool[(i + 2) % guarantorsPool.length]!,
    ];

    const loan = await prisma.loan.create({
      data: {
        loanNo: ls.loanNo,
        borrowerId: mem.id,
        amount: amt,
        principalOutstanding: amt,
        rateAtStart: new Decimal(12),
        purpose: ls.purpose,
        disbursedOn: disbDate,
        nextRenewalOn,
        renewalCount: 0,
        status: LoanStatus.ACTIVE,
        approvedById: admin.id,
        guarantors: { create: gIds.map((gid) => ({ memberId: gid })) },
      },
    });

    const disbJournal = await postJournal({
      date: disbDate,
      description: `Loan Disbursement - Loan ${ls.loanNo} to ${mem.fullName}`,
      refType: 'LOAN',
      refId: loan.id,
      createdById: admin.id,
      lines: [
        { accountCode: '1200', debit: amt, memberId: mem.id },
        { accountCode: '1000', credit: amt, memberId: mem.id },
      ],
    });

    const chargeJournal = await postJournal({
      date: disbDate,
      description: `Loan Disbursement Service Charge - Loan ${ls.loanNo} (${mem.fullName})`,
      refType: 'LOAN',
      refId: loan.id,
      createdById: admin.id,
      lines: [
        { accountCode: '1000', debit: serviceCharge, memberId: mem.id },
        { accountCode: '4300', credit: serviceCharge, memberId: mem.id },
      ],
    });

    if (acct4300) {
      await prisma.otherIncome.create({
        data: {
          date: disbDate,
          accountId: acct4300.id,
          amount: serviceCharge,
          source: `Loan Service Charge (${ls.loanNo})`,
          note: `Disbursement service charge - ${mem.fullName}`,
          journalId: chargeJournal.id,
        },
      });
    }

    await prisma.loanEvent.createMany({
      data: [
        {
          loanId: loan.id,
          type: 'DISBURSE',
          amount: amt,
          eventDate: disbDate,
          principalAfter: amt,
          journalId: disbJournal.id,
          reason: ls.purpose,
        },
        {
          loanId: loan.id,
          type: 'SERVICE_CHARGE',
          amount: serviceCharge,
          eventDate: disbDate,
          principalAfter: amt,
          journalId: chargeJournal.id,
          reason: 'Disbursement service charge (1% or min NPR 500)',
        },
      ],
    });

    createdLoans.push({ id: loan.id, loanNo: ls.loanNo, memberId: mem.id, fullName: mem.fullName, paidInt: ls.paidInt, paidPrin: ls.paidPrin });
  }
  console.log(`Created & disbursed ${createdLoans.length} loans.`);

  // 9. Sync loan interest periods (pass 1 creates periods, pass 2 posts fines)
  const sync1 = await syncLoanInterest(nptToday);
  const sync2 = await syncLoanInterest(nptToday);
  console.log('syncLoanInterest:', { pass1: sync1, pass2: sync2 });

  // 10. Apply realistic partial repayments (interest + principal) & clear older loan fines for paying borrowers
  for (const cl of createdLoans) {
    if (cl.paidInt <= 0 && cl.paidPrin <= 0) continue;
    const totalPay = new Decimal(cl.paidInt + cl.paidPrin);
    const lines: { accountCode: string; debit?: Decimal; credit?: Decimal; memberId?: string }[] = [
      { accountCode: '1000', debit: totalPay, memberId: cl.memberId },
    ];
    if (cl.paidInt > 0) lines.push({ accountCode: '4000', credit: new Decimal(cl.paidInt), memberId: cl.memberId });
    if (cl.paidPrin > 0) lines.push({ accountCode: '1200', credit: new Decimal(cl.paidPrin), memberId: cl.memberId });

    const payJournal = await postJournal({
      date: nptToday,
      description: `Loan Repayment - ${cl.loanNo} (${cl.fullName})`,
      refType: 'PAYMENT',
      createdById: admin.id,
      lines,
    });

    await prisma.payment.create({
      data: {
        receiptNo: `REC-${String(receiptSeq++).padStart(4, '0')}`,
        memberId: cl.memberId,
        kind: 'LOAN',
        loanId: cl.id,
        amount: totalPay,
        method: 'CASH',
        paymentDate: nptToday,
        status: 'POSTED',
        idempotencyKey: `real-loanpay-${cl.loanNo}`,
        note: `Partial repayment (interest ${cl.paidInt}, principal ${cl.paidPrin})`,
        enteredById: admin.id,
        approvedById: admin.id,
        journalId: payJournal.id,
      },
    });

    // Allocate paid interest across oldest periods
    let remInt = new Decimal(cl.paidInt);
    const periods = await prisma.loanInterestPeriod.findMany({
      where: { loanId: cl.id },
      orderBy: [{ bsYear: 'asc' }, { bsMonth: 'asc' }],
    });
    const paidPeriodIds: string[] = [];
    for (const p of periods) {
      if (remInt.lte(0)) break;
      const owed = new Decimal(p.accrued.toString()).minus(p.paid.toString()).minus(p.capitalised.toString());
      if (owed.gt(0)) {
        const apply = Decimal.min(remInt, owed);
        await prisma.loanInterestPeriod.update({
          where: { id: p.id },
          data: { paid: { increment: apply } },
        });
        if (apply.gte(owed)) paidPeriodIds.push(p.id);
        remInt = remInt.minus(apply);
      }
    }
    if (paidPeriodIds.length > 0) {
      await prisma.fine.deleteMany({
        where: { type: 'LOAN_INTEREST', loanInterestPeriodId: { in: paidPeriodIds } },
      });
    }

    if (cl.paidPrin > 0) {
      await prisma.loan.update({
        where: { id: cl.id },
        data: { principalOutstanding: { decrement: new Decimal(cl.paidPrin) } },
      });
      await prisma.loanEvent.create({
        data: {
          loanId: cl.id,
          type: 'REPAYMENT',
          amount: new Decimal(cl.paidPrin),
          eventDate: nptToday,
          principalAfter: new Decimal(
            (await prisma.loan.findUniqueOrThrow({ where: { id: cl.id } })).principalOutstanding.toString()
          ),
          journalId: payJournal.id,
          reason: 'Partial principal repayment',
        },
      });
    }
  }

  // 11. Print final dashboard & Balance Sheet verification
  const paidContrib = await prisma.contributionDue.aggregate({ _sum: { paidAmount: true } });
  const pendingDues = await prisma.contributionDue.findMany({ where: { status: { in: ['PENDING', 'PARTIAL'] } } });
  const pendingContrib = pendingDues.reduce(
    (s, d) => s.plus(new Decimal(d.amount.toString()).minus(d.paidAmount.toString())),
    new Decimal(0)
  );
  const pendingFinesRows = await prisma.fine.findMany({ where: { status: { in: ['PENDING', 'PARTIAL'] } } });
  const pendingFines = pendingFinesRows.reduce(
    (s, f) => s.plus(new Decimal(f.amount.toString()).minus(f.paidAmount.toString()).minus(f.waivedAmount.toString())),
    new Decimal(0)
  );
  const loansAgg = await prisma.loan.aggregate({ where: { status: 'ACTIVE' }, _sum: { principalOutstanding: true } });
  const invAgg = await prisma.investment.aggregate({ where: { status: 'ACTIVE' }, _sum: { currentValue: true, cost: true } });
  const cashAgg = await prisma.journalLine.aggregate({ where: { account: { code: '1000' } }, _sum: { debit: true, credit: true } });
  const cashBal = new Decimal((cashAgg._sum.debit ?? 0).toString()).minus((cashAgg._sum.credit ?? 0).toString());
  const bs = await getBalanceSheet(nptToday);

  console.log('\n=== FINAL REALISTIC DASHBOARD SUMMARY ===');
  console.log(JSON.stringify({
    activeMembers: await prisma.member.count({ where: { status: 'ACTIVE' } }),
    totalDeposited: new Decimal((paidContrib._sum.paidAmount ?? 0).toString()).toFixed(2),
    investmentsCost: new Decimal((invAgg._sum.cost ?? 0).toString()).toFixed(2),
    investmentsCurrentValue: new Decimal((invAgg._sum.currentValue ?? 0).toString()).toFixed(2),
    loansOutstanding: new Decimal((loansAgg._sum.principalOutstanding ?? 0).toString()).toFixed(2),
    cashOnHandAcct1000: cashBal.toFixed(2),
    pendingContributions: pendingContrib.toFixed(2),
    pendingFines: pendingFines.toFixed(2),
    contribFinesCount: await prisma.fine.count({ where: { type: 'CONTRIBUTION' } }),
    loanInterestFinesCount: await prisma.fine.count({ where: { type: 'LOAN_INTEREST' } }),
    otherIncomeRecords: await prisma.otherIncome.count(),
    balanceSheetBalanced: bs.isBalanced,
    balanceSheetAssets: bs.totalAssets.toFixed(2),
    balanceSheetLiabPlusEquity: bs.totalLiabilitiesAndEquity.toFixed(2),
  }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma['$' + 'disconnect']());
