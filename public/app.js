import { FIELDS, parseCents, parseList, toEntries } from "/import.js";
import { DEFAULT_FILTER, GROUP, SORT, STATUS, activeFilters, filterCustomers, filterSubscriptions, groupSubscriptions, isFiltered, restoreFilter, scaleOf, tagsOf, toneOf } from "/filters.js";
import { addMonths, forecast } from "/forecast.js";
import { whatsappUrl } from "/whatsapp.js";

const DAY = 86_400_000;
const view = document.querySelector("#view");
const toastBox = document.querySelector("#toast");
const money = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const euro = (cents) => money.format(cents / 100);
const priceInput = (cents) => (cents / 100).toFixed(2).replace(".", ",");
const german = (iso) => iso.split("-").reverse().join(".");
const days = (iso) => Math.round((Date.parse(iso) - Date.parse(state.today)) / DAY);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const FILTER_KEY = "subscription-planer-filter";
let filter = null;
let revenueFilter = null;
const customerFilter = { text: "", idle: false };
let filtersOpen = false;
let state;
let revenueYear = null;

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "style") Object.assign(el.style, value);
    else if (["value", "checked", "selected", "disabled", "hidden", "required"].includes(key)) el[key] = value;
    else el.setAttribute(key === "cls" ? "class" : key, value === true ? "" : value);
  }
  el.append(...children.flat(3).filter((c) => c != null && c !== false));
  return el;
}

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { "x-abo-client": "1", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Der Server ist nicht erreichbar.");
  }
  if (res.status === 401) {
    location.href = "/login";
    return new Promise(() => {});
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
  return data;
}

let toastTimer;
function toast(message, action) {
  clearTimeout(toastTimer);
  toastBox.replaceChildren(h("span", {}, message));
  if (action) toastBox.append(h("button", { onclick: () => { toastBox.replaceChildren(); attempt(action.run); } }, action.label));
  toastTimer = setTimeout(() => toastBox.replaceChildren(), action ? 10_000 : 5000);
}

async function attempt(fn) {
  try {
    await fn();
  } catch (e) {
    toast(e.message);
  }
}

function loadFilter() {
  try {
    return JSON.parse(localStorage.getItem(FILTER_KEY));
  } catch {
    return null;
  }
}

function saveFilter() {
  try {
    localStorage.setItem(FILTER_KEY, JSON.stringify({ ...filter, text: "", within: null }));
  } catch {
    return;
  }
}

async function reload() {
  state = await api("GET", "/state");
  for (const c of state.customers) {
    const username = state.subscriptions.find((s) => s.customer_id === c.id && s.username)?.username;
    c.label = c.name || username || c.email || c.phone || "Ohne Namen";
  }
  state.customers.sort((a, b) => a.label.localeCompare(b.label, "de"));
  filter = { ...restoreFilter(filter ?? loadFilter(), state.plans), text: filter?.text ?? "", within: filter?.within ?? null };
  revenueFilter = { ...restoreFilter(revenueFilter, state.plans), text: revenueFilter?.text ?? "" };
  render();
}

const change = async (message, request, action) => {
  const result = await request();
  await reload();
  toast(typeof message === "function" ? message(result) : message, action);
};

const customerOf = (s) => state.customers.find((c) => c.id === s.customer_id);
const managerOf = (s) => state.customers.find((c) => c.id === s.managed_by_id);
const planOf = (s) => state.plans.find((p) => p.id === s.plan_id);
const labelOf = (s) => customerOf(s).name || s.username || customerOf(s).label;
const usernameOf = (s) => (s.username === labelOf(s) ? "" : s.username);
const titleOf = (s) => `${labelOf(s)}: ${planOf(s).name}${usernameOf(s) ? ` (${usernameOf(s)})` : ""}`;
const periodsOf = (s) => state.periods.filter((p) => p.subscription_id === s.id);

function whenText(n) {
  if (n === 0) return "läuft heute ab";
  if (n === 1) return "läuft morgen ab";
  if (n === -1) return "seit gestern abgelaufen";
  return n > 0 ? `noch ${n} Tage` : `seit ${-n} Tagen abgelaufen`;
}

function whatsappLink(c, { text, cls } = {}) {
  const href = whatsappUrl(c.phone, text);
  return href && h("a", { cls, href, target: "_blank", rel: "noopener noreferrer", "aria-label": `${c.label} in WhatsApp öffnen` }, "WhatsApp");
}

const field = (label, input, hint) => h("label", {}, label, input, hint && h("small", {}, hint));
const input = (name, value = "", props = {}) => h("input", { name, value: value ?? "", autocomplete: "off", ...props });
const check = (name, label, checked = false) => h("label", { cls: "check" }, h("input", { type: "checkbox", name, checked }), label);
const option = (value, label, selected) => h("option", { value, selected }, label);
const values = (form) => Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]));

function readPrice(value) {
  const cents = parseCents(value);
  if (cents === null) throw new Error("Der Preis ist nicht lesbar. Beispiel: 12,50");
  return cents;
}

function openDialog(title, content, onsubmit) {
  const problem = h("p", { cls: "problem", role: "alert" });
  const form = h("form", { novalidate: true }, h("h1", {}, title), content, problem);
  const dialog = h("dialog", { "aria-label": title }, form);
  const guard = async (fn) => {
    problem.textContent = "";
    const buttons = [...form.querySelectorAll("button")].filter((b) => !b.disabled);
    buttons.forEach((b) => (b.disabled = true));
    try {
      if ((await fn()) !== false) dialog.close();
    } catch (e) {
      problem.textContent = e.message;
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    guard(() => onsubmit?.(values(form), e.submitter));
  });
  dialog.addEventListener("close", () => dialog.remove());
  form.querySelector(".actions")?.prepend(problem);
  if (matchMedia("(pointer: coarse)").matches) {
    const heading = form.querySelector("h1");
    heading.tabIndex = -1;
    heading.autofocus = true;
  }
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, form, guard };
}

const cancel = () => h("button", { type: "button", cls: "plain", onclick: (e) => e.target.closest("dialog").close() }, "Abbrechen");

const foot = (main, extras) => h("div", { cls: "foot" }, h("div", { cls: "actions" }, main), h("div", { cls: "extras" }, extras));

function confirmDelete(title, text, run) {
  openDialog(
    title,
    [h("p", {}, text), h("div", { cls: "actions" }, h("button", { cls: "danger" }, "Endgültig löschen"), cancel())],
    run
  );
}

function dayEditor(initial) {
  const list = h("div", { cls: "days" });
  const add = (n = 14) => {
    const amount = h("input", { type: "number", min: 0, max: 365, value: Math.abs(n), "aria-label": "Anzahl Tage" });
    const direction = h(
      "select",
      { "aria-label": "Zeitpunkt" },
      option("before", "Tage vor Ablauf", n >= 0),
      option("after", "Tage nach Ablauf", n < 0)
    );
    const row = h("div", {}, amount, direction, h("button", { type: "button", cls: "plain", onclick: () => row.remove() }, "Entfernen"));
    list.append(row);
  };
  initial.forEach((d) => add(d));
  return {
    el: h("div", {}, list, h("button", { type: "button", cls: "plain", onclick: () => add() }, "Zeitpunkt hinzufügen")),
    read: () =>
      [...list.children].map((row) => {
        const n = Number(row.querySelector("input").value);
        if (row.querySelector("input").value === "" || !Number.isInteger(n) || n < 0 || n > 365) {
          throw new Error("Erinnerungstage müssen ganze Zahlen von 0 bis 365 sein.");
        }
        return row.querySelector("select").value === "after" && n > 0 ? -n : n;
      }),
  };
}

function reminderFields(current) {
  const editor = dayEditor(current?.length ? current : state.settings.days);
  const mode = current == null ? "default" : current.length ? "own" : "none";
  const box = h("div", { hidden: mode !== "own" }, editor.el);
  const select = h(
    "select",
    { onchange: () => (box.hidden = select.value !== "own") },
    option("default", "Wie in den Einstellungen", mode === "default"),
    option("own", "Eigene Zeitpunkte", mode === "own"),
    option("none", "Keine Erinnerung", mode === "none")
  );
  return {
    el: h("div", { cls: "field wide" }, field("Erinnerungen", select), box),
    read: () => (select.value === "default" ? null : select.value === "none" ? [] : editor.read()),
  };
}

const customerOptions = (selected, exclude) =>
  state.customers
    .filter((c) => c.id !== exclude)
    .map((c) => option(c.id, c.email && c.email !== c.label ? `${c.label} (${c.email})` : c.label, c.id === selected));

const customerSelect = (name, empty, selected, exclude) => h("select", { name }, option("", empty, !selected), customerOptions(selected, exclude));

const customerFields = (c) => [
  field("Name", input("name", c?.name), "Leer lassen, wenn du nur den Username kennst"),
  field("E-Mail", input("email", c?.email, { type: "email" })),
  field("Telefon", input("phone", c?.phone, { type: "tel" })),
  field("Geworben von", customerSelect("referredById", "Niemandem", c?.referred_by_id, c?.id)),
];

const managerField = (s) =>
  field("Verwaltet von", customerSelect("managedById", "Kunde selbst", s?.managed_by_id, s?.customer_id), "Wenn sich ein anderer Kunde um dieses Abo kümmert");

const planOptions = (selected) =>
  state.plans.filter((p) => !p.archived || p.id === selected).map((p) => option(p.id, p.name, p.id === selected));

function newSubscription(customerId) {
  if (!state.plans.some((p) => !p.archived)) {
    return editPlan(null, "Lege zuerst eine Abo-Art mit Standardpreis und Laufzeit an.", () => newSubscription(customerId));
  }
  const fresh = h("div", { cls: "new-customer", hidden: Boolean(customerId) }, customerFields());
  const customer = h(
    "select",
    { name: "customerId", onchange: () => (fresh.hidden = customer.value !== "") },
    option("", "Neuer Kunde", !customerId),
    customerOptions(customerId)
  );
  const plan = h("select", { name: "planId" }, planOptions());
  const price = input("price", "", { inputmode: "decimal" });
  const months = input("months", "", { type: "number", min: 1, max: 120 });
  const starts = input("startsOn", state.today, { type: "date" });
  const expires = input("expiresOn", "", { type: "date" });
  const dates = () => {
    if (starts.value && Number(months.value) > 0) expires.value = addMonths(starts.value, Number(months.value));
  };
  const preset = () => {
    const p = state.plans.find((x) => x.id === Number(plan.value));
    price.value = priceInput(p.price_cents);
    months.value = p.months;
    dates();
  };
  plan.addEventListener("change", preset);
  months.addEventListener("input", dates);
  starts.addEventListener("change", dates);
  preset();
  const reminders = reminderFields(null);
  openDialog(
    "Neues Abo",
    [
      h(
        "div",
        { cls: "form" },
        h("label", { cls: "wide" }, "Kunde", customer),
        fresh,
        field("Abo-Art", plan),
        field("Username", input("username", "", { autocapitalize: "none", spellcheck: "false" }), "Gilt nur für dieses Abo"),
        field("Preis in Euro", price),
        field("Laufzeit in Monaten", months),
        field("Beginn", starts),
        field("Ablaufdatum", expires),
        managerField(),
        check("paid", "Schon bezahlt"),
        reminders.el,
        h("label", { cls: "wide" }, "Notiz", h("textarea", { name: "note" }))
      ),
      h("div", { cls: "actions" }, h("button", { cls: "primary" }, "Abo anlegen"), cancel()),
    ],
    (v) =>
      change("Abo angelegt", () =>
        api("POST", "/subscriptions", {
          customerId: Number(v.customerId) || null,
          customer: { name: v.name, email: v.email, phone: v.phone, referredById: Number(v.referredById) || null },
          managedById: Number(v.managedById) || null,
          username: v.username,
          planId: Number(v.planId),
          priceCents: readPrice(v.price),
          months: Number(v.months),
          startsOn: v.startsOn,
          expiresOn: v.expiresOn,
          paid: v.paid === "on",
          note: v.note,
          reminderDays: reminders.read(),
        })
      )
  );
}

function renew(s) {
  const expired = days(s.expires_on) < 0;
  const expires = input("expiresOn", addMonths(s.expires_on, s.months), { type: "date" });
  const base = h(
    "select",
    { name: "base", onchange: () => (expires.value = addMonths(base.value === "today" ? state.today : s.expires_on, s.months)) },
    option("expiry", `Ablaufdatum (${german(s.expires_on)})`),
    option("today", `Heute (${german(state.today)})`)
  );
  openDialog(
    `${titleOf(s)} verlängern`,
    [
      h(
        "div",
        { cls: "form" },
        expired && h("label", { cls: "wide" }, "Verlängern ab", base),
        field("Neues Ablaufdatum", expires, `Laufzeit: ${count(s.months, "Monat", "Monate")}`),
        field("Preis in Euro", input("price", priceInput(s.price_cents), { inputmode: "decimal" })),
        field("Bezahlt am", input("paidOn", state.today, { type: "date" }), "Gilt nur für „Verlängern, bezahlt“")
      ),
      h(
        "div",
        { cls: "actions" },
        h("button", { cls: "primary", value: "paid" }, "Verlängern, bezahlt"),
        h("button", { value: "open" }, "Verlängern, noch offen"),
        cancel()
      ),
    ],
    (v, button) =>
      change(
        (r) => `Verlängert bis ${german(r.expiresOn)}`,
        () =>
          api("POST", `/subscriptions/${s.id}/renew`, {
            expectedExpiry: s.expires_on,
            fromToday: v.base === "today",
            expiresOn: v.expiresOn,
            priceCents: readPrice(v.price),
            paid: button?.value !== "open",
            paidOn: v.paidOn,
          }),
        { label: "Rückgängig", run: () => change("Verlängerung zurückgenommen", () => api("POST", `/subscriptions/${s.id}/undo-renewal`)) }
      )
  );
}

function periodTable(s) {
  const periods = periodsOf(s);
  return h(
    "div",
    { cls: "table" },
    h(
      "table",
      {},
      h("thead", {}, h("tr", {}, h("th", {}, "Zeitraum"), h("th", { cls: "num" }, "Betrag"), h("th", {}, "Zahlung"))),
      h(
        "tbody",
        {},
        periods.map((p) =>
          h(
            "tr",
            {},
            h("td", {}, p.from_on ? `${german(p.from_on)} bis ${german(p.to_on)}` : `bis ${german(p.to_on)}`),
            h("td", { cls: "num" }, euro(p.amount_cents)),
            h("td", {}, h("button", { type: "button", onclick: (e) => { e.target.closest("dialog").close(); editPayment(s, p); } }, p.paid ? (p.paid_on ? `Bezahlt am ${german(p.paid_on)}` : "Bezahlt") : "Offen"))
          )
        )
      )
    )
  );
}

function editPayment(s, p) {
  openDialog(
    `Zahlung für ${titleOf(s)}`,
    [
      h(
        "div",
        { cls: "form" },
        field("Betrag in Euro", input("amount", priceInput(p.amount_cents), { inputmode: "decimal" })),
        field("Bezahlt am", input("paidOn", p.paid_on ?? state.today, { type: "date" }))
      ),
      h(
        "div",
        { cls: "actions" },
        h("button", { cls: "primary", value: "paid" }, "Als bezahlt speichern"),
        h("button", { value: "open" }, "Als offen speichern"),
        cancel()
      ),
    ],
    (v, button) => {
      const paid = button?.value !== "open";
      return change(paid ? "Als bezahlt gespeichert" : "Als offen gespeichert", () =>
        api("PUT", `/periods/${p.id}/payment`, { paid, paidOn: v.paidOn, amountCents: readPrice(v.amount) })
      );
    }
  );
}

function editSubscription(s) {
  const c = customerOf(s);
  const m = managerOf(s);
  const reminders = reminderFields(s.reminder_days);
  const { dialog } = openDialog(
    titleOf(s),
    [
      h(
        "div",
        { cls: "contact" },
        h("button", { type: "button", onclick: () => { dialog.close(); editCustomer(c); } }, "Kunde öffnen"),
        c.phone && h("span", {}, c.phone),
        whatsappLink(c, { text: s.whatsapp_text }),
        c.email && h("a", { href: `mailto:${c.email}` }, c.email)
      ),
      m &&
        h(
          "div",
          { cls: "contact" },
          h("span", {}, "Verwaltet von ", h("button", { type: "button", cls: "link", onclick: () => { dialog.close(); editCustomer(m); } }, m.label)),
          m.phone && h("span", {}, m.phone),
          whatsappLink(m),
          m.email && h("a", { href: `mailto:${m.email}` }, m.email)
        ),
      h(
        "div",
        { cls: "form" },
        field("Abo-Art", h("select", { name: "planId" }, planOptions(s.plan_id))),
        field("Username", input("username", s.username, { autocapitalize: "none", spellcheck: "false" })),
        field("Preis in Euro", input("price", priceInput(s.price_cents), { inputmode: "decimal" }), "Gilt ab der nächsten Verlängerung"),
        field("Ablaufdatum", input("expiresOn", s.expires_on, { type: "date" })),
        field("Laufzeit in Monaten", input("months", s.months, { type: "number", min: 1, max: 120 })),
        managerField(s),
        reminders.el,
        h("label", { cls: "wide" }, "Notiz", h("textarea", { name: "note", value: s.note })),
        h("div", { cls: "wide" }, check("ended", "Abo ist beendet (keine Erinnerungen mehr)", Boolean(s.ended)))
      ),
      h("h2", {}, "Zeiträume und Zahlungen"),
      periodTable(s),
      foot([h("button", { cls: "primary" }, "Änderungen speichern"), cancel()], [
        h(
          "button",
          {
            type: "button",
            cls: "plain danger",
            onclick: () => {
              dialog.close();
              confirmDelete("Abo löschen?", `Das Abo von ${labelOf(s)} und alle zugehörigen Zahlungen verschwinden auch aus den Einnahmen. Wenn es nur ausläuft, markiere es besser als beendet.`, () =>
                change("Abo gelöscht", () => api("DELETE", `/subscriptions/${s.id}`))
              );
            },
          },
          "Löschen"
        ),
      ]),
    ],
    (v) =>
      change("Änderungen gespeichert", () =>
        api("PUT", `/subscriptions/${s.id}`, {
          planId: Number(v.planId),
          username: v.username,
          priceCents: readPrice(v.price),
          months: Number(v.months),
          expiresOn: v.expiresOn,
          ended: v.ended === "on",
          note: v.note,
          managedById: Number(v.managedById) || null,
          reminderDays: reminders.read(),
        })
      )
  );
}

function editCustomer(c) {
  const subs = c ? state.subscriptions.filter((s) => s.customer_id === c.id) : [];
  const managed = c ? state.subscriptions.filter((s) => s.managed_by_id === c.id) : [];
  const referrer = c && state.customers.find((x) => x.id === c.referred_by_id);
  const referred = c ? state.customers.filter((x) => x.referred_by_id === c.id) : [];
  const customerLink = (x) => h("button", { type: "button", cls: "link", onclick: () => { dialog.close(); editCustomer(x); } }, x.label);
  const subscriptionItem = (s, title) =>
    h(
      "li",
      {},
      h("button", { type: "button", cls: "link", onclick: () => { dialog.close(); editSubscription(s); } }, title),
      s.ended ? ", beendet" : `, ${whenText(days(s.expires_on))} (${german(s.expires_on)})`
    );
  const { dialog } = openDialog(
    c ? c.label : "Neuer Kunde",
    [
      h("div", { cls: "form" }, customerFields(c), h("label", { cls: "wide" }, "Notiz", h("textarea", { name: "note", value: c?.note ?? "" }))),
      subs.length > 0 && [
        h("h2", {}, "Abos"),
        h(
          "ul",
          {},
          subs.map((s) => subscriptionItem(s, s.username ? `${planOf(s).name} (${s.username})` : planOf(s).name))
        ),
      ],
      managed.length > 0 && [h("h2", {}, "Verwaltet für andere"), h("ul", {}, managed.map((s) => subscriptionItem(s, titleOf(s))))],
      referrer && h("p", {}, "Geworben von ", customerLink(referrer)),
      referred.length > 0 && [h("h2", {}, "Hat geworben"), h("ul", {}, referred.map((x) => h("li", {}, customerLink(x))))],
      foot([h("button", { cls: "primary" }, c ? "Änderungen speichern" : "Kunde anlegen"), cancel()], [
        c && h("button", { type: "button", cls: "plain", onclick: () => { dialog.close(); newSubscription(c.id); } }, "Neues Abo"),
        c &&
          h(
            "button",
            {
              type: "button",
              cls: "plain danger",
              onclick: () => {
                dialog.close();
                confirmDelete(`${c.label} löschen?`, `Damit verschwinden auch ${count(subs.length, "Abo", "Abos")} und alle Zahlungen dieses Kunden, auch aus den Einnahmen.`, () =>
                  change("Kunde gelöscht", () => api("DELETE", `/customers/${c.id}`))
                );
              },
            },
            "Löschen"
          ),
      ]),
    ],
    (v) => {
      const body = { ...v, referredById: Number(v.referredById) || null };
      return change(c ? "Änderungen gespeichert" : "Kunde angelegt", () => (c ? api("PUT", `/customers/${c.id}`, body) : api("POST", "/customers", body)));
    }
  );
}

function editPlan(p, intro, after) {
  const used = p && state.subscriptions.some((s) => s.plan_id === p.id);
  const { guard } = openDialog(
    p ? p.name : "Neue Abo-Art",
    [
      intro && h("p", {}, intro),
      h(
        "div",
        { cls: "form" },
        h("label", { cls: "wide" }, "Bezeichnung", input("name", p?.name)),
        field("Standardpreis in Euro", input("price", p ? priceInput(p.price_cents) : "", { inputmode: "decimal" }), p && "Bestehende Abos behalten ihren Preis"),
        field("Laufzeit in Monaten", input("months", p?.months ?? 12, { type: "number", min: 1, max: 120 })),
        h("label", { cls: "wide" }, "Tags", input("tags", p?.tags), h("small", {}, "Mehrere mit Komma trennen. In Nachrichten stehen sie an der Stelle von {tags}.")),
        p && h("div", { cls: "wide" }, check("archived", "Bei neuen Abos ausblenden", Boolean(p.archived)))
      ),
      foot([h("button", { cls: "primary" }, p ? "Änderungen speichern" : "Abo-Art anlegen"), cancel()], [
        p && !used &&
          h("button", { type: "button", cls: "plain danger", onclick: () => guard(() => change("Abo-Art gelöscht", () => api("DELETE", `/plans/${p.id}`))) }, "Löschen"),
      ]),
    ],
    async (v) => {
      const body = { name: v.name, priceCents: readPrice(v.price), months: Number(v.months), tags: v.tags, archived: v.archived === "on" };
      await change(p ? "Änderungen gespeichert" : "Abo-Art angelegt", () => (p ? api("PUT", `/plans/${p.id}`, body) : api("POST", "/plans", body)));
      if (after) setTimeout(after);
    }
  );
}

function subscriptionRow(s, scale) {
  const c = customerOf(s);
  const left = days(s.expires_on);
  const open = periodsOf(s).filter((p) => !p.paid);
  const marks = s.reminder_days ?? state.settings.days;
  const tone = toneOf(left);
  return h(
    "li",
    {
      cls: "row",
      onclick: (e) => {
        if (!e.target.closest("a, button") && !String(getSelection())) editSubscription(s);
      },
    },
    h(
      "div",
      { cls: "who" },
      h("button", { cls: "link", onclick: () => editSubscription(s) }, labelOf(s)),
      h("small", {}, [planOf(s).name, usernameOf(s)].filter(Boolean).join(", ")),
      managerOf(s) && h("small", {}, `verwaltet von ${managerOf(s).label}`),
      s.note && h("small", { cls: "note", title: s.note }, s.note.replace(/\s*\n\s*/g, ", "))
    ),
    s.ended
      ? h("div")
      : h(
          "div",
          { cls: left < 0 ? "track over" : "track", "aria-hidden": "true" },
          left >= 0 && h("i", { cls: tone, style: { width: `${Math.min(100, (left / scale) * 100)}%` } }),
          left >= 0 && marks.filter((d) => d > scale * 0.04 && d < scale).map((d) => h("b", { style: { left: `${(d / scale) * 100}%` } }))
        ),
    h("div", { cls: "when" }, h("span", { cls: s.ended ? "" : tone }, s.ended ? "beendet" : whenText(left)), h("small", {}, german(s.expires_on))),
    h(
      "div",
      { cls: "money" },
      h("div", {}, euro(s.price_cents)),
      open.length
        ? h("button", { cls: "amber", onclick: () => editPayment(s, open[open.length - 1]) }, `${euro(open.reduce((sum, p) => sum + p.amount_cents, 0))} offen`)
        : h("small", {}, "bezahlt")
    ),
    h("div", { cls: "go" }, whatsappLink(c, { text: s.whatsapp_text, cls: "button" }), h("button", { onclick: () => renew(s), "aria-label": `${titleOf(s)} verlängern` }, "Verlängern"))
  );
}

function runway() {
  const last = Math.max(60, ...state.settings.days.map((d) => d * 2));
  const marks = [0, ...new Set(state.settings.days.filter((d) => d > last * 0.2 && d < last * 0.8)), last].sort((a, b) => a - b);
  const pick = (d) => {
    filter.within = filter.within === d ? null : d;
    filter.status = "all";
    saveFilter();
    render();
    view.querySelector(`.scale [data-days="${d}"]`)?.focus({ preventScroll: true });
  };
  return h(
    "div",
    { cls: "runway" },
    h(
      "div",
      { cls: "scale", role: "group", "aria-label": "Nach Restlaufzeit filtern" },
      marks.map((d) => {
        const label = d ? `Läuft in den nächsten ${d} Tagen ab` : "Läuft heute ab";
        return h(
          "button",
          { "data-days": d, "aria-pressed": String(filter.within === d), "aria-label": label, title: label, onclick: () => pick(d) },
          d === 0 ? "heute" : d === last ? `${d} Tage` : String(d)
        );
      })
    )
  );
}

function subscriptionItems() {
  return state.subscriptions.map((s) => {
    const c = customerOf(s);
    return {
      subscription: s,
      name: labelOf(s),
      username: s.username,
      email: c.email,
      phone: c.phone,
      plan: planOf(s).name,
      tags: planOf(s).tags,
      planId: s.plan_id,
      price: s.price_cents,
      left: days(s.expires_on),
      expires: s.expires_on,
      ended: s.ended,
      open: periodsOf(s).some((p) => !p.paid),
      note: s.note,
      manager: managerOf(s)?.label,
    };
  });
}

function filterBar({ filter: f, placeholder, onchange, payments = false, extra = [] }) {
  const select = (label, value, entries, read) =>
    field(label, h("select", { onchange: (e) => onchange(read(e.target.value)) }, entries.map(([v, text]) => option(v, text, v === value))));
  const tags = tagsOf(state.plans);
  const panel = h(
    "div",
    { cls: "panel", id: "filter-panel" },
    select("Laufzeit", f.status, Object.entries(STATUS), (status) => ({ status, within: null })),
    state.plans.length > 1 && select("Abo-Art", f.plan, [["", "Alle Abo-Arten"], ...state.plans.map((p) => [String(p.id), p.name])], (plan) => ({ plan })),
    tags.length > 0 && select("Tag", f.tag, [["", "Alle Tags"], ...tags.map((t) => [t, t])], (tag) => ({ tag })),
    payments && select("Zahlungen", f.open ? "open" : "", [["", "Alle Zahlungen"], ["open", "Nur offene"]], (v) => ({ open: v === "open" })),
    extra.map(([label, key, entries]) => select(label, f[key], Object.entries(entries), (v) => ({ [key]: v })))
  );
  const toggle = h("button", { cls: "toggle", "aria-controls": "filter-panel", onclick: () => { filtersOpen = !filtersOpen; label(); } });
  const label = () => {
    const active = activeFilters(f, state.plans).length;
    toggle.textContent = active ? `Filter (${active})` : "Filter";
    toggle.setAttribute("aria-expanded", String(filtersOpen));
    panel.hidden = !filtersOpen;
  };
  label();
  const search = h("input", { type: "search", placeholder, "aria-label": "Abos durchsuchen", value: f.text, oninput: (e) => onchange({ text: e.target.value }) });
  return { bar: h("div", { cls: "filters" }, search, toggle, panel), label };
}

function filterSummary(f, found, total, onchange) {
  if (!isFiltered(f)) return null;
  const apply = (changes) => {
    onchange(changes);
    render();
    view.querySelector(".toggle")?.focus({ preventScroll: true });
  };
  const { sort, group, ...cleared } = DEFAULT_FILTER;
  return h(
    "div",
    { cls: "matches" },
    h("span", {}, `${found} von ${count(total, "Abo", "Abos")}`),
    activeFilters(f, state.plans).map(({ label, reset }) =>
      h("button", { cls: "chip", "aria-label": `Filter ${label} entfernen`, onclick: () => apply(reset) }, label, h("span", { "aria-hidden": "true" }, "×"))
    ),
    h("button", { cls: "plain", onclick: () => apply(cleared) }, "Filter zurücksetzen")
  );
}

function subscriptionList(onchange) {
  const items = subscriptionItems();
  const matches = filterSubscriptions(items, filter);
  const summary = filterSummary(filter, matches.length, items.length, onchange);
  const scale = scaleOf(items);
  if (!matches.length) return h("div", {}, summary, runway(), h("div", { cls: "empty" }, h("p", {}, "Kein Abo passt zu dieser Auswahl.")));
  const active = matches.filter((s) => !s.ended);
  const ended = matches.filter((s) => s.ended);
  const rows = (items) => h("ul", { cls: "rows" }, items.map((i) => subscriptionRow(i.subscription, scale)));
  return h(
    "div",
    {},
    summary,
    active.length > 0 && runway(),
    groupSubscriptions(active, filter.group).map(({ title, items: list }) =>
      h(
        "section",
        { cls: title ? "" : "flat" },
        title && h("h2", {}, title, h("small", {}, `${count(list.length, "Abo", "Abos")}, ${euro(list.reduce((sum, i) => sum + i.price, 0))}`)),
        rows(list)
      )
    ),
    ended.length > 0 && h("details", { open: filter.status === "ended" }, h("summary", {}, h("h2", { style: { display: "inline-block" } }, `Beendet (${ended.length})`)), rows(ended))
  );
}

function subscriptionsView() {
  const active = state.subscriptions.filter((s) => !s.ended);
  const expired = active.filter((s) => days(s.expires_on) < 0).length;
  const soon = active.filter((s) => days(s.expires_on) >= 0 && days(s.expires_on) <= 30).length;
  const open = state.periods.filter((p) => !p.paid).reduce((sum, p) => sum + p.amount_cents, 0);
  if (!state.subscriptions.length) {
    return [
      h("div", { cls: "head" }, h("h1", {}, "Noch keine Abos")),
      h(
        "div",
        { cls: "empty" },
        h("p", {}, "Übernimm deine bisherige Liste oder lege das erste Abo von Hand an."),
        h("div", { cls: "actions" }, h("a", { cls: "button primary", href: "#import" }, "Liste importieren"), h("button", { onclick: () => newSubscription() }, "Neues Abo"))
      ),
    ];
  }
  const update = (changes) => {
    Object.assign(filter, changes);
    saveFilter();
    list.replaceChildren(subscriptionList(update));
    label();
  };
  const list = h("div", {}, subscriptionList(update));
  const { bar, label } = filterBar({
    filter,
    placeholder: "Name, Username oder Notiz",
    onchange: update,
    payments: true,
    extra: [["Gruppieren nach", "group", GROUP], ["Sortieren nach", "sort", SORT]],
  });
  const headline = expired || soon
    ? [expired && `${expired} abgelaufen`, soon && `${soon} ${soon === 1 ? "läuft" : "laufen"} in 30 Tagen ab`].filter(Boolean).join(", ")
    : "In den nächsten 30 Tagen läuft nichts ab";
  return [
    h(
      "div",
      { cls: "head" },
      h("div", {}, h("h1", {}, headline), h("p", { cls: "soft" }, `${count(active.length, "aktives Abo", "aktive Abos")}, ${open ? `${euro(open)} offen` : "alles bezahlt"}`)),
      h("div", { cls: "actions" }, h("button", { cls: "primary", onclick: () => newSubscription() }, "Neues Abo"), h("a", { cls: "button", href: "#import" }, "Importieren"))
    ),
    bar,
    list,
  ];
}

function customerTable() {
  const items = state.customers.map((c) => {
    const subs = state.subscriptions.filter((s) => s.customer_id === c.id);
    const active = subs.filter((s) => !s.ended);
    return { ...c, customer: c, subs: active, active: active.length, usernames: subs.map((s) => s.username), referrer: state.customers.find((x) => x.id === c.referred_by_id) };
  });
  const matches = filterCustomers(items, customerFilter);
  if (!matches.length) return h("div", { cls: "empty" }, h("p", {}, "Kein Kunde passt zu dieser Auswahl."));
  return h(
    "div",
    { cls: "table", style: { marginTop: "1rem" } },
    h(
      "table",
      { cls: "cards" },
      h("thead", {}, h("tr", {}, ["Name", "E-Mail", "Telefon", "Aktive Abos"].map((t) => h("th", {}, t)))),
      h(
        "tbody",
        {},
        matches.map(({ customer: c, subs, referrer }) =>
          h(
            "tr",
            {},
            h("td", {}, h("button", { cls: "link", onclick: () => editCustomer(c) }, c.label), referrer && h("div", { cls: "soft" }, `geworben von ${referrer.label}`)),
            h("td", {}, c.email && h("a", { href: `mailto:${c.email}` }, c.email)),
            h("td", {}, c.phone && [h("a", { href: `tel:${c.phone.replace(/[^\d+]/g, "")}` }, c.phone), " ", whatsappLink(c)]),
            h("td", {}, subs.map((s) => h("div", {}, planOf(s).name)))
          )
        )
      )
    )
  );
}

function customersView() {
  const head = h("div", { cls: "head" }, h("h1", {}, "Kunden"), h("div", { cls: "actions" }, h("button", { cls: "primary", onclick: () => editCustomer(null) }, "Neuer Kunde"), h("a", { cls: "button", href: "#import" }, "Importieren")));
  if (!state.customers.length) {
    return [head, h("div", { cls: "empty" }, h("p", {}, "Kunden entstehen beim Anlegen eines Abos oder beim Import."), h("a", { href: "#import" }, "Liste importieren"))];
  }
  const list = h("div", {}, customerTable());
  const update = (changes) => {
    Object.assign(customerFilter, changes);
    list.replaceChildren(customerTable());
  };
  return [
    head,
    h(
      "div",
      { cls: "filters" },
      h("input", { type: "search", placeholder: "Name, Username, E-Mail oder Telefon", "aria-label": "Kunden durchsuchen", value: customerFilter.text, oninput: (e) => update({ text: e.target.value }) }),
      h("label", { cls: "check" }, h("input", { type: "checkbox", checked: customerFilter.idle, onchange: (e) => update({ idle: e.target.checked }) }), "Nur ohne aktives Abo")
    ),
    list,
  ];
}

function forecastSection(subscriptions, periods) {
  const months = forecast(subscriptions, periods, state.today);
  const total = months.reduce((t, m) => t + m.cents, 0);
  if (!total) return null;
  const max = Math.max(...months.map((m) => m.cents));
  const expired = subscriptions.filter((s) => !s.ended && days(s.expires_on) < 0).length;
  const label = (month) => new Date(`${month}-01T00:00`).toLocaleDateString("de-DE", { month: "long", year: "numeric" });
  return [
    h("h2", {}, "Voraussichtlich, wenn alle verlängern"),
    h("p", {}, `${euro(total)} in 12 Monaten, im Schnitt ${euro(Math.round(total / 12))} pro Monat.`),
    h(
      "p",
      { cls: "soft" },
      `Jedes Abo zählt mit seinem jetzigen Preis in dem Monat, in dem es abläuft, kürzere Laufzeiten mehrfach. ${expired ? `${count(expired, "abgelaufenes Abo steht", "abgelaufene Abos stehen")} im laufenden Monat. ` : ""}Schon verlängerte Abos bleiben mit dem Betrag der Verlängerung enthalten, auch wenn er noch offen ist. Beendete Abos und die erste Zahlung neuer Abos sind nicht enthalten.`
    ),
    h(
      "div",
      { cls: "table" },
      h(
        "table",
        {},
        h("thead", {}, h("tr", {}, h("th", {}, "Monat"), h("th", { cls: "bar" }), h("th", { cls: "num" }, "Anzahl"), h("th", { cls: "num" }, "Erwartet"))),
        h(
          "tbody",
          {},
          months.map((m) =>
            h(
              "tr",
              {},
              h("td", {}, label(m.month)),
              h("td", { cls: "bar planned" }, h("i", { style: { width: `${(m.cents / max) * 100}%` } })),
              h("td", { cls: m.count ? "num" : "num soft" }, String(m.count)),
              h("td", { cls: m.cents ? "num" : "num soft" }, euro(m.cents))
            )
          )
        ),
        h("tfoot", {}, h("tr", {}, h("td", {}, "Gesamt"), h("td"), h("td", { cls: "num" }, String(months.reduce((t, m) => t + m.count, 0))), h("td", { cls: "num" }, euro(total))))
      )
    ),
  ];
}

function revenueView() {
  const update = (changes) => {
    Object.assign(revenueFilter, changes);
    const next = revenueParts(update);
    head.replaceChildren(next.head);
    body.replaceChildren(...next.body);
    label();
  };
  const parts = revenueParts(update);
  const head = h("div", {}, parts.head);
  const body = h("div", {}, parts.body);
  const { bar, label } = filterBar({ filter: revenueFilter, placeholder: "Name, Username oder Notiz", onchange: update });
  return [head, state.subscriptions.length > 0 && bar, body];
}

function revenueParts(onchange) {
  const matches = filterSubscriptions(subscriptionItems(), revenueFilter).map((i) => i.subscription);
  const ids = new Set(matches.map((s) => s.id));
  const periods = state.periods.filter((p) => ids.has(p.subscription_id));
  const paid = periods.filter((p) => p.paid && p.paid_on);
  const undated = periods.filter((p) => p.paid && !p.paid_on);
  const current = state.today.slice(0, 4);
  const years = [...new Set([current, ...state.periods.filter((p) => p.paid && p.paid_on).map((p) => p.paid_on.slice(0, 4))])].sort().reverse();
  const year = years.includes(revenueYear) ? revenueYear : current;
  const sum = (prefix) => paid.filter((p) => p.paid_on.startsWith(prefix)).reduce((t, p) => t + p.amount_cents, 0);
  const months = Array.from({ length: 12 }, (_, i) => ({
    label: new Date(2000, i, 1).toLocaleDateString("de-DE", { month: "long" }),
    cents: sum(`${year}-${String(i + 1).padStart(2, "0")}`),
  }));
  const max = Math.max(1, ...months.map((m) => m.cents));
  const open = periods.filter((p) => !p.paid).reduce((t, p) => t + p.amount_cents, 0);
  const head = h(
    "div",
    { cls: "head" },
    h("div", {}, h("h1", {}, `${euro(sum(year))} im Jahr ${year}`), h("p", { cls: "soft" }, `Gezählt wird das Datum der Zahlung. ${open ? `${euro(open)} sind noch offen.` : "Es ist nichts offen."}`)),
    years.length > 1 && field("Jahr", h("select", { onchange: (e) => { revenueYear = e.target.value; render(); } }, years.map((y) => option(y, y, y === year))))
  );
  const summary = filterSummary(revenueFilter, matches.length, state.subscriptions.length, onchange);
  if (summary && !matches.length) return { head, body: [summary, h("div", { cls: "empty" }, h("p", {}, "Kein Abo passt zu dieser Auswahl."))] };
  const body = [
    summary,
    undated.length > 0 && h("p", {}, `${count(undated.length, "importierter Zeitraum ist", "importierte Zeiträume sind")} bezahlt, aber ohne Zahlungsdatum. Diese ${euro(undated.reduce((t, p) => t + p.amount_cents, 0))} zählen hier nicht mit.`),
    h(
      "div",
      { cls: "table", style: { marginTop: "1.5rem" } },
      h(
        "table",
        {},
        h("thead", {}, h("tr", {}, h("th", {}, "Monat"), h("th", { cls: "bar" }), h("th", { cls: "num" }, "Einnahmen"))),
        h("tbody", {}, months.map((m) => h("tr", {}, h("td", {}, m.label), h("td", { cls: "bar" }, h("i", { style: { width: `${(m.cents / max) * 100}%` } })), h("td", { cls: "num" }, m.cents ? euro(m.cents) : h("span", { cls: "soft" }, euro(0)))))),
        h("tfoot", {}, h("tr", {}, h("td", {}, "Gesamt"), h("td"), h("td", { cls: "num" }, euro(sum(year)))))
      )
    ),
    forecastSection(matches, periods),
    years.length > 1 && [
      h("h2", {}, "Alle Jahre"),
      h("div", { cls: "table" }, h("table", {}, h("tbody", {}, years.map((y) => h("tr", {}, h("td", {}, y), h("td", { cls: "num" }, euro(sum(y))))))))
    ],
  ];
  return { head, body: body.flat(3).filter(Boolean) };
}

function settingsView() {
  const s = state.settings;
  const editor = dayEditor(s.days);
  const problem = h("p", { cls: "problem", role: "alert" });
  const save = async () => {
    const v = values(form);
    await api("PUT", "/settings", { ...v, enabled: v.enabled === "on", days: editor.read() });
  };
  const guard = async (fn) => {
    problem.textContent = "";
    try {
      await fn();
    } catch (e) {
      problem.textContent = e.message;
    }
  };
  const form = h(
    "form",
    { cls: "form", novalidate: true, onsubmit: (e) => { e.preventDefault(); guard(() => change("Einstellungen gespeichert", save)); } },
    h("div", { cls: "wide" }, check("enabled", "Erinnerungen automatisch senden", s.enabled)),
    h("fieldset", { cls: "wide" }, h("legend", {}, "Zeitpunkte"), editor.el, h("p", { cls: "soft" }, "0 Tage bedeutet am Ablauftag. Für einzelne Abos kannst du im Abo eigene Zeitpunkte festlegen.")),
    field("Senden ab", input("time", s.time, { type: "time" })),
    field("Mehrere fällige Abos", h("select", { name: "mode" }, option("single", "Eine Nachricht je Abo", s.mode === "single"), option("digest", "Eine gemeinsame Nachricht", s.mode === "digest"))),
    h("label", { cls: "wide" }, "Titel", input("title", s.title)),
    h("label", { cls: "wide" }, "Text", h("textarea", { name: "body", value: s.body })),
    h("p", { cls: "wide soft" }, "Platzhalter: ", ["name", "vorname", "username", "email", "telefon", "abo", "tags", "preis", "ablauf", "tage", "wann"].map((k, i) => [i ? ", " : "", h("code", {}, `{${k}}`)]), ". {wann} ergibt zum Beispiel „läuft in 7 Tagen ab“ oder „ist seit 3 Tagen abgelaufen“, {tags} die Tags der Abo-Art."),
    h(
      "label",
      { cls: "wide" },
      "WhatsApp-Text an Kunden",
      h("textarea", { name: "whatsapp", value: s.whatsapp }),
      h("small", {}, "Steht im Chat schon bereit, wenn du bei einem Abo auf WhatsApp klickst. Die Platzhalter gelten auch hier. Leer lassen, um nur den Chat zu öffnen.")
    ),
    h(
      "label",
      { cls: "wide" },
      "Apprise-Adresse",
      input("appriseUrl", s.appriseUrl, { type: "url", placeholder: state.appriseDefault }),
      h("small", {}, state.appriseDefault ? "Leer lassen, um die Adresse aus der Server-Konfiguration zu verwenden." : "Zum Beispiel http://apprise:8000/notify/apprise")
    ),
    field("Tag", input("appriseTag", s.appriseTag), "Optional, wählt Ziele aus der Apprise-Konfiguration aus"),
    field("Direkte Ziele", input("appriseTargets", s.appriseTargets), "Optional, Apprise-URLs mit Komma getrennt. Die Adresse muss dann auf /notify/ enden."),
    h("div", { cls: "wide" }, problem),
    h(
      "div",
      { cls: "actions wide" },
      h("button", { cls: "primary" }, "Einstellungen speichern"),
      h("button", { type: "button", onclick: () => guard(async () => { await save(); await change("Testnachricht gesendet", () => api("POST", "/reminders/test")); }) }, "Speichern und testen"),
      h("button", { type: "button", cls: "plain", onclick: () => guard(async () => { await save(); await change((r) => (r.sent ? `${count(r.sent, "Abo", "Abos")} gemeldet` : "Gerade ist keine Erinnerung fällig"), () => api("POST", "/reminders/run")); }) }, "Speichern und Fällige jetzt senden")
    )
  );
  return [
    h("h1", {}, "Einstellungen"),
    h("h2", {}, "Erinnerungen"),
    h("section", { cls: "block" }, form),
    state.messages.length > 0 && [
      h("h2", {}, "Zuletzt gesendet"),
      h(
        "div",
        { cls: "table" },
        h("table", {}, h("tbody", {}, state.messages.map((m) => h("tr", {}, h("td", {}, new Date(m.sent_at).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" })), h("td", {}, m.title), h("td", { cls: m.error ? "red" : "soft" }, m.error ?? "gesendet")))))
      ),
    ],
    h("div", { cls: "head", style: { alignItems: "end" } }, h("h2", {}, "Abo-Arten"), h("button", { onclick: () => editPlan(null) }, "Neue Abo-Art")),
    state.plans.length > 0 &&
      h(
        "div",
        { cls: "table", style: { marginTop: "0.5rem" } },
        h(
          "table",
          {},
          h("thead", {}, h("tr", {}, h("th", {}, "Bezeichnung"), h("th", {}, "Laufzeit"), h("th", { cls: "num" }, "Standardpreis"))),
          h("tbody", {}, state.plans.map((p) => h("tr", {}, h("td", {}, h("button", { cls: "link", onclick: () => editPlan(p) }, p.name), p.archived ? h("span", { cls: "soft" }, " (ausgeblendet)") : null, p.tags && h("div", { cls: "soft" }, p.tags)), h("td", {}, count(p.months, "Monat", "Monate")), h("td", { cls: "num" }, euro(p.price_cents)))))
        )
      ),
    h("h2", {}, "Bisherige Liste"),
    h("p", {}, h("a", { href: "#import" }, "Liste aus Text oder Datei importieren")),
  ];
}

function importView() {
  let parsed = { rows: [], mapping: [] };
  const plan = input("plan", state.plans.find((p) => !p.archived)?.name ?? "", { oninput: () => preview() });
  const months = input("months", state.plans.find((p) => !p.archived)?.months ?? 12, { type: "number", min: 1, max: 120, oninput: () => preview() });
  const paid = h("select", {}, option("paid", "Schon bezahlt"), option("open", "Noch offen"));
  const result = h("div");
  const area = h("textarea", { rows: 8, "aria-label": "Liste", placeholder: "Name; Username; E-Mail; Telefon; Preis; Ablaufdatum", oninput: () => read() });
  const file = h("input", { type: "file", accept: ".txt,.csv,.tsv,.md,text/*", onchange: async () => { if (file.files[0]) { area.value = await file.files[0].text(); read(); } } });
  const read = () => {
    parsed = parseList(area.value);
    preview();
  };
  const entries = () => toEntries(parsed, { plan: plan.value.trim(), months: Number(months.value), plans: state.plans });
  const preview = () => {
    if (!parsed.rows.length) return result.replaceChildren();
    const list = entries();
    const good = list.filter((e) => !e.problems.length).map((e) => e.entry);
    const bad = list.length - good.length;
    const assign = (i, chosen) => {
      parsed.mapping = parsed.mapping.map((x, j) => (j === i ? chosen : x === chosen && chosen !== "note" ? "" : x));
      preview();
    };
    const fieldSelect = (i) =>
      h(
        "select",
        { "aria-label": `Spalte ${i + 1}`, onchange: (e) => assign(i, e.target.value) },
        option("", "Ignorieren", !parsed.mapping[i]),
        Object.entries(FIELDS).map(([k, label]) => option(k, label, k === parsed.mapping[i]))
      );
    const sample = (i) => parsed.rows.map((r) => r[i]).find(Boolean) || "leer";
    result.replaceChildren(
      h("h2", {}, "Vorschau"),
      h("p", {}, "Prüfe, ob jede Spalte richtig zugeordnet ist."),
      h(
        "div",
        { cls: "narrow" },
        h("div", { cls: "mapping" }, parsed.mapping.map((_, i) => h("div", {}, h("span", {}, sample(i)), fieldSelect(i)))),
        h(
          "ul",
          { cls: "rows entries" },
          list.map(({ entry, problems }) =>
            h(
              "li",
              {},
              h("strong", {}, entry.name || entry.username || entry.email || entry.phone || "Ohne Namen"),
              h("small", {}, [entry.plan, entry.username, entry.priceCents === null ? "" : euro(entry.priceCents), entry.expiresOn ? `bis ${german(entry.expiresOn)}` : ""].filter(Boolean).join(", ")),
              h("small", {}, [entry.email, entry.phone].filter(Boolean).join(", ")),
              entry.note && h("small", {}, entry.note),
              h("small", { cls: problems.length ? "red" : "" }, problems.join(", ") || `in Ordnung, ${count(entry.months, "Monat", "Monate")}`)
            )
          )
        )
      ),
      h(
        "div",
        { cls: "table broad" },
        h(
          "table",
          {},
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              h("th", { style: { minWidth: "11rem" } }, "Ergebnis"),
              parsed.mapping.map((_, i) => h("td", {}, fieldSelect(i)))
            )
          ),
          h("tbody", {}, parsed.rows.map((row, i) => h("tr", {}, h("td", { cls: list[i].problems.length ? "red" : "soft" }, list[i].problems.join(", ") || `in Ordnung, ${count(list[i].entry.months, "Monat", "Monate")}`), row.map((c) => h("td", { style: { whiteSpace: "pre-line" } }, c)))))
        )
      ),
      bad > 0 ? h("p", { cls: "red" }, `${count(bad, "Zeile wird", "Zeilen werden")} nicht importiert. Du kannst sie oben im Text korrigieren.`) : "",
      h(
        "div",
        { cls: "actions", style: { marginTop: "1rem" } },
        h(
          "button",
          {
            cls: "primary",
            disabled: !good.length,
            onclick: (e) =>
              attempt(async () => {
                e.target.disabled = true;
                try {
                  const r = await api("POST", "/import", { rows: good, paid: paid.value === "paid" });
                  location.hash = "#abos";
                  await reload();
                  toast(`${count(r.added, "Abo", "Abos")} importiert${r.updated ? `, bei ${r.updated} die Notiz ergänzt` : ""}${r.skipped ? `, ${r.skipped} schon vorhanden` : ""}`);
                } finally {
                  e.target.disabled = false;
                }
              }),
          },
          `${count(good.length, "Abo", "Abos")} importieren`
        )
      )
    );
  };
  return [
    h("h1", {}, "Liste importieren"),
    h("p", {}, "Füge deine Notiz ein oder wähle die Datei. Zeilen mit Semikolon, Komma, Tabulator oder senkrechtem Strich werden erkannt, ebenso Blöcke wie „Name: …“ mit einer Angabe pro Zeile. Alles, was in kein anderes Feld passt, kommt in die Notiz des Abos."),
    h(
      "div",
      { cls: "form", style: { marginTop: "1.5rem" } },
      h("div", { cls: "wide" }, area),
      h("label", { cls: "wide" }, "Oder Datei wählen", file),
      field("Abo-Art", plan, "Für Zeilen ohne eigene Abo-Art. Neue Arten werden angelegt."),
      field("Laufzeit in Monaten", months, "Für Verlängerungen, wenn sie sich nicht aus der Abo-Art ergibt"),
      field("Laufende Zeiträume sind", paid, "Bezahlte zählen ohne Zahlungsdatum nicht in die Einnahmen")
    ),
    result,
  ];
}

const VIEWS = { abos: subscriptionsView, kunden: customersView, einnahmen: revenueView, einstellungen: settingsView, import: importView };

function render() {
  const name = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : "abos";
  document.body.dataset.view = name === "import" ? "einstellungen" : name;
  view.replaceChildren(...[VIEWS[name]()].flat(3).filter((n) => n != null && n !== false));
  for (const a of document.querySelectorAll("nav a")) {
    const active = a.hash === `#${name === "import" ? "einstellungen" : name}`;
    if (active) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  document.querySelector("#account").replaceChildren(
    ...(state.authDisabled
      ? []
      : [h("span", {}, state.user.name), h("button", { cls: "plain", onclick: () => attempt(async () => { await api("POST", "/auth/logout"); location.href = "/login?loggedout=1"; }) }, "Abmelden")])
  );
}

window.addEventListener("hashchange", () => {
  if (!state) return;
  render();
  scrollTo(0, 0);
});
document.addEventListener("visibilitychange", () => {
  const typing = document.querySelector("dialog[open]") || ["#einstellungen", "#import"].includes(location.hash);
  if (!document.hidden && state && !typing && document.activeElement?.type !== "search") attempt(reload);
});

reload().catch((e) => view.replaceChildren(h("p", { cls: "problem", role: "alert" }, e.message)));
