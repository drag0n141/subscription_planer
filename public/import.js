export const FIELDS = {
  name: "Name",
  username: "Username",
  email: "E-Mail",
  phone: "Telefon",
  price: "Preis",
  expires: "Ablaufdatum",
  plan: "Abo-Art",
  note: "Notiz",
};

const HEADERS = [
  ["note", /notiz|info|bemerk|anmerk|kommentar|hinweis|sonstig/i],
  ["username", /user|benutzer|login|nick/i],
  ["email", /mail/i],
  ["phone", /tel|handy|mobil|phone|rufnummer/i],
  ["price", /preis|price|betrag|kosten/i],
  ["expires", /ablauf|expir|gültig|läuft|ende|\bbis\b|^datum$/i],
  ["plan", /abo|\bart\b|plan|paket|tarif|produkt/i],
  ["name", /name|kunde/i],
];

const pad = (n) => String(n).padStart(2, "0");

export function parseDate(value) {
  const s = String(value ?? "").trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  let y, mo, d;
  if (m) [, y, mo, d] = m.map(Number);
  else {
    m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})$/);
    if (!m) return null;
    [, d, mo, y] = m.map(Number);
    if (y < 100) y += 2000;
  }
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : null;
}

export function parseCents(value) {
  let s = String(value ?? "").replace(/€|EUR|euro/gi, "").replace(/\s/g, "").replace(/,-+$/, "");
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, "");
  s = s.replace(",", ".");
  return /^\d+(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : null;
}

const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const isPhone = (s) => /^\+?[\d\s()/-]{6,}$/.test(s) && s.replace(/\D/g, "").length >= 6 && !parseDate(s);
const isPrice = (s) => parseCents(s) !== null && (/€|EUR|euro/i.test(s) || /^\d{1,4}([.,]\d{1,2})?$/.test(s));

const headerField = (label) => HEADERS.find(([, re]) => re.test(label))?.[0] ?? "";

function split(line, delimiter) {
  if (delimiter instanceof RegExp) return line.split(delimiter).map((s) => s.trim());
  const cells = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = "";
    } else if (c === delimiter && !(c === "," && isDecimalComma(line, i))) {
      cells.push(cell.trim());
      cell = "";
    } else cell += c;
  }
  cells.push(cell.trim());
  return cells;
}

const isDecimalComma = (line, i) => /(^|[\s,])\d+$/.test(line.slice(0, i)) && /^\d{2}(?!\d)\s*(€|EUR|,|$)/i.test(line.slice(i + 1));

function keyValueRecords(text) {
  const records = [];
  let current = {};
  let pairs = 0;
  let lines = 0;
  const flush = () => {
    if (Object.keys(current).length) records.push(current);
    current = {};
  };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) {
      flush();
      continue;
    }
    lines += 1;
    const m = line.match(/^[\s*-]*([^:;|,@\t]{2,30}):\s*(.*)$/);
    const field = m ? headerField(m[1]) : "";
    if (!field || field === "note") {
      const text = field ? m[2].trim() : line.replace(/^[\s*-]+/, "").trim();
      if (field) pairs += 1;
      if (text) current.note = current.note ? `${current.note}\n${text}` : text;
      continue;
    }
    pairs += 1;
    if (field in current) flush();
    current[field] = m[2].trim();
  }
  flush();
  return lines && pairs / lines >= 0.4 ? records.filter((r) => Object.keys(r).some((f) => f !== "note")) : null;
}

export function parseList(text) {
  const records = keyValueRecords(text);
  if (records) {
    const mapping = Object.keys(FIELDS).filter((f) => records.some((r) => f in r));
    return { rows: records.map((r) => mapping.map((f) => r[f] ?? "")), mapping, labels: [] };
  }

  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !/^[\s|:=-]+$/.test(l));
  if (!lines.length) return { rows: [], mapping: [], labels: [] };
  const delimiter =
    ["\t", ";", "|", ",", /\s+[-–]\s+/, /\s{2,}/].find(
      (d) => lines.filter((l) => split(l, d).length >= 3).length >= lines.length * 0.4
    ) ?? /\s{2,}/;
  const cells = lines.map((l) => split(delimiter === "|" ? l.trim().replace(/^\||\|$/g, "") : l, delimiter));
  const extras = new Map();
  let rows = [];
  for (const row of cells) {
    const text = row.filter(Boolean).join(" ");
    if (row.length === 1 && rows.length) {
      const last = rows.at(-1);
      extras.set(last, extras.has(last) ? `${extras.get(last)}\n${text}` : text);
    } else rows.push(row);
  }

  const width = Math.max(...rows.map((r) => r.length));
  rows = rows.map((r) => [...r, ...Array(width - r.length).fill(""), ...(extras.size ? [extras.get(r) ?? ""] : [])]);

  const looksLikeData = (s) => isEmail(s) || parseDate(s) || isPhone(s) || isPrice(s);
  const isHeader = rows[0].filter(headerField).length >= 2 && !rows[0].some(looksLikeData);
  if (isHeader) {
    const used = new Set();
    const mapping = rows[0].map((label) => {
      const f = headerField(label);
      if (!f || used.has(f)) return "note";
      used.add(f);
      return f;
    });
    const labels = rows[0].map((label, i) => (mapping[i] === "note" && headerField(label) !== "note" ? label : ""));
    return { rows: rows.slice(1), mapping, labels };
  }

  const mapping = Array(rows[0].length).fill("");
  if (extras.size) mapping[width] = "note";
  const share = (i, test) => {
    const filled = rows.map((r) => r[i]).filter(Boolean);
    return filled.length ? filled.filter(test).length / filled.length : 0;
  };
  for (const [field, test] of [["email", isEmail], ["expires", parseDate], ["price", isPrice], ["phone", isPhone]]) {
    const i = mapping.findIndex((m, index) => !m && share(index, test) > 0.6);
    if (i >= 0) mapping[i] = field;
  }
  for (const field of ["name", "username"]) {
    const i = mapping.findIndex((m, index) => !m && share(index, () => true) > 0);
    if (i >= 0) mapping[i] = field;
  }
  return { rows, mapping: mapping.map((m) => m || "note"), labels: [] };
}

const TERMS = [[/viertelj|quartal/i, 3], [/halbj/i, 6], [/monat/i, 1], [/jahr|jährlich/i, 12]];

export function guessMonths(name) {
  const m = name.match(/(\d{1,2})\s*-?\s*monat/i);
  if (m && Number(m[1]) > 0) return Number(m[1]);
  return TERMS.find(([re]) => re.test(name))?.[1] ?? null;
}

export function toEntries({ rows, mapping, labels = [] }, { plan, months, plans = [] }) {
  const monthsOf = (name) => plans.find((p) => p.name.toLowerCase() === name.toLowerCase())?.months ?? guessMonths(name) ?? months;
  return rows.map((row) => {
    const value = (field) => {
      const i = mapping.indexOf(field);
      return i < 0 ? "" : row[i] ?? "";
    };
    const note = row
      .map((text, i) => (mapping[i] === "note" && text ? (labels[i] ? `${labels[i]}: ${text}` : text) : ""))
      .filter(Boolean)
      .join("\n");
    const entry = {
      name: value("name"),
      username: value("username"),
      email: value("email"),
      phone: value("phone"),
      note,
      plan: value("plan") || plan,
      priceCents: parseCents(value("price")),
      expiresOn: parseDate(value("expires")),
      months: value("plan") ? monthsOf(value("plan")) : months,
    };
    const problems = [];
    if (!entry.name && !entry.username && !entry.email && !entry.phone) problems.push("Name oder Username fehlt");
    if (entry.priceCents === null) problems.push(value("price") ? "Preis nicht lesbar" : "Preis fehlt");
    if (!entry.expiresOn) problems.push(value("expires") ? "Datum nicht lesbar" : "Datum fehlt");
    if (!entry.plan) problems.push("Abo-Art fehlt");
    return { entry, problems };
  });
}
