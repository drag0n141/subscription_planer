export function addMonths(iso, months) {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

export function forecast(subscriptions, today, length = 12) {
  const first = `${today.slice(0, 7)}-01`;
  const months = Array.from({ length }, (_, i) => ({ month: addMonths(first, i).slice(0, 7), cents: 0, count: 0 }));
  const byMonth = new Map(months.map((m) => [m.month, m]));
  const end = addMonths(first, length);
  for (const s of subscriptions) {
    if (s.ended) continue;
    const start = s.expires_on < today ? today : s.expires_on;
    for (let i = 0; ; i += 1) {
      const due = addMonths(start, i * s.months);
      if (due >= end) break;
      const month = byMonth.get(due.slice(0, 7));
      month.cents += s.price_cents;
      month.count += 1;
    }
  }
  return months;
}
