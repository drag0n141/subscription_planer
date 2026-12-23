const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, "0");
const parts = (iso) => iso.split("-").map(Number);

export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localTime = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = parts(value);
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1970 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export function daysBetween(from, to) {
  const [a, b, c] = parts(from);
  const [x, y, z] = parts(to);
  return Math.round((Date.UTC(x, y - 1, z) - Date.UTC(a, b - 1, c)) / DAY);
}

export function addMonths(iso, months) {
  const [y, m, d] = parts(iso);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${pad(month + 1)}-${pad(Math.min(d, last))}`;
}

export const germanDate = (iso) => iso.split("-").reverse().join(".");

export function whenText(days) {
  if (days === 0) return "läuft heute ab";
  if (days === 1) return "läuft morgen ab";
  if (days === -1) return "ist seit gestern abgelaufen";
  return days > 0 ? `läuft in ${days} Tagen ab` : `ist seit ${-days} Tagen abgelaufen`;
}
