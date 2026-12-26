import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const TRANSACTIONAL_TABLES = [
  'DistributionLine',
  'Distribution',
  'PaymentAllocation',
  'Payment',
  'Fine',
  'ContributionDue',
  'LoanGuarantor',
  'LoanInterestPeriod',
  'LoanEvent',
  'LoanAccrual',
  'Loan',
  'SavingsAccrual',
  'MemberDocument',
  'DonationEntry',
  'Donation',
  'Member',
  'InvestmentValuation',
  'Investment',
  'OtherAsset',
  'JournalLine',
  'Journal',
  'Expense',
  'OtherIncome',
  'AuditLog',
  'CronRun',
] as const;

async function getCounts() {
  return {
    // Kept config / system tables
    user: await prisma.user.count(),
    account: await prisma.account.count(),
    setting: await prisma.setting.count(),
    rateHistory: await prisma.rateHistory.count(),
    classRule: await prisma.classRule.count(),
    investmentCategory: await prisma.investmentCategory.count(),
    accountingPeriod: await prisma.accountingPeriod.count(),
    // Cleared transactional / user tables
    member: await prisma.member.count(),
    memberDocument: await prisma.memberDocument.count(),
    contributionDue: await prisma.contributionDue.count(),
    payment: await prisma.payment.count(),
    paymentAllocation: await prisma.paymentAllocation.count(),
    fine: await prisma.fine.count(),
    loan: await prisma.loan.count(),
    loanGuarantor: await prisma.loanGuarantor.count(),
    loanInterestPeriod: await prisma.loanInterestPeriod.count(),
    loanEvent: await prisma.loanEvent.count(),
    savingsAccrual: await prisma.savingsAccrual.count(),
    loanAccrual: await prisma.loanAccrual.count(),
    investment: await prisma.investment.count(),
    investmentValuation: await prisma.investmentValuation.count(),
    otherAsset: await prisma.otherAsset.count(),
    journal: await prisma.journal.count(),
    journalLine: await prisma.journalLine.count(),
    expense: await prisma.expense.count(),
    otherIncome: await prisma.otherIncome.count(),
    distribution: await prisma.distribution.count(),
    distributionLine: await prisma.distributionLine.count(),
    auditLog: await prisma.auditLog.count(),
    cronRun: await prisma.cronRun.count(),
    donation: await prisma.donation.count(),
    donationEntry: await prisma.donationEntry.count(),
  };
}

async function main() {
  const confirmed = process.argv.includes('--yes');

  const before = await getCounts();
  const nonZeroBefore = Object.fromEntries(
    Object.entries(before).filter(
      ([k, v]) =>
        v > 0 &&
        ![
          'user',
          'account',
          'setting',
          'rateHistory',
          'classRule',
          'investmentCategory',
          'accountingPeriod',
        ].includes(k)
    )
  );

  if (!confirmed) {
    console.log('Dry run — no records were deleted.');
    console.log('Transactional records currently in database:', JSON.stringify(nonZeroBefore, null, 2));
    console.log('\nTo actually clear all transactional records (keeping users & system config), run:');
    console.log('  pnpm exec tsx scripts/reset-records.ts --yes');
    return;
  }

  console.log('Clearing transactional records:', JSON.stringify(nonZeroBefore, null, 2));

  // Single atomic TRUNCATE across only the transactional/user tables.
  // Preserves User, Account, Setting, RateHistory, ClassRule, InvestmentCategory, AccountingPeriod.
  // Does not fire BEFORE DELETE FOR EACH ROW triggers, keeping journal immutability triggers intact.
  const quotedTables = TRANSACTIONAL_TABLES.map((t) => `"${t}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${quotedTables}`);

  const after = await getCounts();
  console.log('\nRemaining counts after reset:', JSON.stringify(after, null, 2));

  const triggers = await prisma.$queryRawUnsafe<
    Array<{ tgname: string; tgenabled: string }>
  >(
    `SELECT tgname, tgenabled FROM pg_trigger WHERE tgname IN ('trg_journal_immutable', 'trg_journal_line_immutable', 'trg_journal_balance')`
  );
  console.log('\nJournal triggers verified:', JSON.stringify(triggers, null, 2));
}

main()
  .catch((e) => {
    console.error('Reset failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
