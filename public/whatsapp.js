const DEFAULT_COUNTRY = "49";

export function whatsappUrl(phone, text = "") {
  const number = String(phone ?? "").replace(/\(0\)/g, "").trim();
  let digits = number.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = DEFAULT_COUNTRY + digits.slice(1);
  else if (!number.startsWith("+") && /^1[567]\d/.test(digits)) digits = DEFAULT_COUNTRY + digits;
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}
