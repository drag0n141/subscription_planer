export function addMonths(iso, months) {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

// Every term after the first one is a renewal. It counts where the subscription was due before it was renewed. Overdue
// ones belong to the current month, as long as they are open or were paid in it.
function renewals(subscriptions, periods, first) {
  const active = new Set(subscriptions.filter((s) => !s.ended).map((s) => s.id));
  const firstTerm = new Map();
  for (const p of periods) firstTerm.set(p.subscription_id, Math.min(p.id, firstTerm.get(p.subscription_id) ?? p.id));
  return periods
    .filter((p) => active.has(p.subscription_id) && p.from_on && p.id !== firstTerm.get(p.subscription_id))
    .filter((p) => p.from_on >= first || !p.paid || p.paid_on?.slice(0, 7) === first.slice(0, 7))
    .map((p) => ({ due: p.from_on < first ? first : p.from_on, cents: p.amount_cents }));
}

export function forecast(subscriptions, periods, today, length = 12) {
  const first = `${today.slice(0, 7)}-01`;
  const months = Array.from({ length }, (_, i) => ({ month: addMonths(first, i).slice(0, 7), cents: 0, count: 0 }));
  const byMonth = new Map(months.map((m) => [m.month, m]));
  const end = addMonths(first, length);
  const add = (due, cents) => {
    const month = byMonth.get(due.slice(0, 7));
    month.cents += cents;
    month.count += 1;
  };
  for (const r of renewals(subscriptions, periods, first)) if (r.due < end) add(r.due, r.cents);
  for (const s of subscriptions) {
    if (s.ended) continue;
    const start = s.expires_on < today ? today : s.expires_on;
    for (let i = 0; ; i += 1) {
      const due = addMonths(start, i * s.months);
      if (due >= end) break;
      add(due, s.price_cents);
    }
  }
  return months;
}
