const DEFAULT_COUNTRY = "49";

export function whatsappUrl(phone) {
  const text = String(phone ?? "").replace(/\(0\)/g, "").trim();
  let digits = text.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = DEFAULT_COUNTRY + digits.slice(1);
  else if (!text.startsWith("+") && /^1[567]\d/.test(digits)) digits = DEFAULT_COUNTRY + digits;
  return /^[1-9]\d{7,14}$/.test(digits) ? `https://wa.me/${digits}` : null;
}
