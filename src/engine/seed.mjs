export const demoDate = '2026-05-14';

export function seedPackets() {
  return [
    {
      campaign: {
        id: 'harbor-mortgage', title: 'Harbor Home Purchase', product: 'mortgage',
        channel: 'Paid social', owner: 'Jordan Lee', reviewer: 'Maya Chen',
      },
      submittedAt: '2026-05-14T14:00:00.000Z',
      creative: {
        headline: '5.75% APR on a 30-year fixed-rate mortgage',
        body: 'Planning your next move? Explore a fixed-rate purchase mortgage from Harbor Home Lending.',
        disclosure: 'For eligible borrowers. Rates may change before lock. Subject to credit approval and property eligibility.',
        evidenceIds: ['harbor-rate-sheet'],
      },
      sources: [{
        id: 'harbor-rate-sheet', title: 'Harbor Home Lending mortgage rate sheet', product: 'mortgage',
        reference: 'HHL-30F-0512 §2', issuedOn: '2026-05-12', effectiveOn: '2026-05-12',
        expiresOn: '2026-05-31', facts: { interestRate: 5.75, apr: 6.08, termYears: 30, rateType: 'fixed' },
        summary: 'Example pricing for a 30-year conventional purchase mortgage. The note rate and the APR are different figures.',
      }],
    },
    {
      campaign: {
        id: 'northstar-card', title: 'Northstar Everyday Card', product: 'credit-card',
        channel: 'Email', owner: 'Sam Rivera', reviewer: 'Maya Chen',
      },
      submittedAt: '2026-05-14T13:30:00.000Z',
      creative: {
        headline: '0% intro APR on purchases for 12 months',
        body: 'Make more room for everyday expenses with the Northstar Everyday Card.',
        disclosure: 'After the introductory period, 19.99%–27.99% variable APR applies. No annual fee. Subject to credit approval.',
        evidenceIds: ['northstar-pricing'],
      },
      sources: [{
        id: 'northstar-pricing', title: 'Northstar Everyday Card pricing matrix', product: 'credit-card',
        reference: 'NEC-2026-Q2 §1', issuedOn: '2026-04-27', effectiveOn: '2026-05-01',
        expiresOn: '2026-06-30', facts: { introApr: 0, introMonths: 12, minApr: 19.99, maxApr: 27.99, annualFee: 0, rateType: 'variable' },
        summary: 'Introductory purchase pricing and the regular APR range. The ongoing APR depends on creditworthiness.',
      }],
    },
    {
      campaign: {
        id: 'cedar-loan', title: 'Cedar Grove Personal Loan', product: 'personal-loan',
        channel: 'Affiliate landing page', owner: 'Alex Morgan', reviewer: 'Maya Chen',
      },
      submittedAt: '2026-05-14T12:45:00.000Z',
      creative: {
        headline: 'Borrow at 8.49% APR with a 36-month term',
        body: 'Cover a planned expense with predictable monthly payments from Cedar Grove Lending.',
        disclosure: 'Example rate for qualified borrowers. Terms and availability vary.',
        evidenceIds: ['cedar-april-pricing'],
      },
      sources: [{
        id: 'cedar-april-pricing', title: 'Cedar Grove April pricing memo', product: 'personal-loan',
        reference: 'CGL-PL-APRIL §3', issuedOn: '2026-04-01', effectiveOn: '2026-04-01',
        expiresOn: '2026-04-30', facts: { apr: 8.49, termMonths: 36, rateType: 'fixed' },
        summary: 'Archived April example. It cannot substantiate May pricing even though the numbers match.',
      }, {
        id: 'cedar-may-pricing', title: 'Cedar Grove May pricing memo', product: 'personal-loan',
        reference: 'CGL-PL-MAY §3', issuedOn: '2026-05-08', effectiveOn: '2026-05-09',
        expiresOn: '2026-05-31', facts: { apr: 8.49, termMonths: 36, rateType: 'fixed' },
        summary: 'Current May example for qualified borrowers, available to attach to a new submission.',
      }],
    },
  ];
}
