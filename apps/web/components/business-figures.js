import { amount, duration, number } from '@/lib/format';
import { EmptyState } from './ui/card';
import { StatTile } from './charts';

/** Figures of the business itself, only from what was recorded here. Areas a person can't open are missing from the data. */
export function BusinessFigures({ figures: f, period, className = 'sm:grid-cols-2 xl:grid-cols-4' }) {
  const tiles = [];
  if (f.finance) {
    const month = new Date(`${f.finance.month}-01T00:00:00Z`).toLocaleDateString('en', { month: 'long', timeZone: 'UTC' });
    tiles.push(['Income', amount(f.finance.income, f.currency), `${month} so far`], ['Profit', amount(f.finance.profit, f.currency), `after ${amount(f.finance.expenses, f.currency)} of expenses`]);
  }
  if (f.sales && (f.sales.open || f.sales.won || f.sales.added)) {
    tiles.push(['Open leads', number(f.sales.open), f.sales.openValue ? `worth ${amount(f.sales.openValue, f.currency)} if won` : `${number(f.sales.added)} new ${period}`], ['Leads won', number(f.sales.won), 'in total']);
    if (f.sales.emailsSent) tiles.push(['Emails sent', number(f.sales.emailsSent), period]);
  }
  if (f.support && (f.support.open || f.support.added)) tiles.push(['Open tickets', number(f.support.open), f.support.medianAnswerSeconds == null ? `${number(f.support.added)} new ${period}` : `usually answered in ${duration(f.support.medianAnswerSeconds)}`]);
  if (f.published) tiles.push(['Texts published', number(f.published), period]);
  if (f.objectives.active || f.objectives.achieved) tiles.push(['Active objectives', number(f.objectives.active), `${number(f.objectives.achieved)} achieved`]);
  if (!tiles.length) return <EmptyState title="Nothing recorded yet">Figures appear here once you add objectives, leads, tickets or income and expenses. Nothing is estimated.</EmptyState>;
  return <div className={`grid gap-3 ${className}`}>{tiles.map(([label, value, note]) => <StatTile key={label} label={label} value={value} note={note} />)}</div>;
}
