import assert from "node:assert/strict";
import { test } from "node:test";
import { whatsappUrl } from "../public/whatsapp.js";

test("phone numbers become international WhatsApp links", () => {
  for (const phone of ["0151 23456789", "+49 151 23456789", "0049 151/234567-89", "+49 (0)151 23456789", "4915123456789", "151 23456789"]) {
    assert.equal(whatsappUrl(phone), "https://wa.me/4915123456789", phone);
  }
  assert.equal(whatsappUrl("+43 660 1234567"), "https://wa.me/436601234567");
  assert.equal(whatsappUrl("+1 555 010 0199"), "https://wa.me/15550100199");
});

test("a prepared message is encoded", () => {
  assert.equal(whatsappUrl("0151 23456789", "Hallo & 5 €?\nGruß"), "https://wa.me/4915123456789?text=Hallo%20%26%205%20%E2%82%AC%3F%0AGru%C3%9F");
});

test("unusable numbers get no link", () => {
  for (const phone of ["", null, undefined, "unbekannt", "123"]) assert.equal(whatsappUrl(phone), null);
});
