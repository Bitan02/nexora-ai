const nf = (options) => new Intl.NumberFormat('en', options);
const plain = nf(), short = nf({ notation: 'compact', maximumFractionDigits: 1 });

export const number = (n) => (Math.abs(n) >= 10_000 ? short.format(n) : plain.format(n));
/** AI costs are often far below a cent, and "$0.00" would look like free. */
export const usd = (n) => (n === 0 ? '$0' : n < 0.0001 ? '<$0.0001' : n < 1 ? `$${n.toFixed(n < 0.01 ? 4 : 3)}` : `$${n.toFixed(2)}`);
export const amount = (n, currency) => { try { return nf({ style: 'currency', currency, maximumFractionDigits: 0 }).format(n); } catch { return `${plain.format(n)} ${currency}`; } };
export const percent = (r) => (r == null ? '–' : `${Math.round(r * 100)}%`);

export function duration(seconds) {
  if (seconds == null) return '–';
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 172_800) return `${(seconds / 3600).toFixed(seconds < 36_000 ? 1 : 0)} h`;
  return `${Math.round(seconds / 86_400)} days`;
}

export function ago(date) {
  const s = (Date.now() - new Date(date)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return s < 604_800 ? `${Math.floor(s / 86_400)} d ago` : new Date(date).toLocaleDateString();
}
