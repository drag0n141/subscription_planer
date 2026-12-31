# Subscription-Planer

Keep track of the subscriptions you sell: who has what, when it expires, whether it is paid, and what it earns.

- **Self-hosted:** one container, SQLite storage, no external database
- **Sign-in through your identity provider** (OIDC)
- **Reminders through [Apprise](https://github.com/caronc/apprise-api)** with freely configurable timing and text
- **Works on desktop, tablet and phone**, in light and dark mode

The interface is in German.

## Contents

- [Quick start](#quick-start)
- [Installation](#installation)
- [Configuration](#configuration)
- [Features](#features)
- [Operation](#operation)
- [Development](#development)
- [Technical details](#technical-details)

## Quick start

To try it locally without an identity provider (Node.js 22.13 or newer; the image and CI use 26):

```bash
npm ci
AUTH_DISABLED=true npm start
```

Then open <http://localhost:8080/>.

> [!WARNING]
> `AUTH_DISABLED=true` is for development only. There is no login in that mode.

## Installation

1. **Create a client in your identity provider** with the redirect URI `<APP_URL>/api/auth/oidc/callback`.
2. **Create the configuration** and fill in the [required variables](#required):

   ```bash
   cp .env.example .env
   ```

3. **Start the container:**

   ```bash
   docker compose up -d
   ```

This uses the published image `ghcr.io/drag0n141/subscription_planer:latest`. To build it locally instead, run
`docker compose up -d --build`. Data is stored in the `subscription_planer_data` volume (`/data`).

Run the app behind TLS. An `https://` address in `APP_URL` enables `Secure` cookies.

> [!IMPORTANT]
> Everyone the identity provider lets in sees and edits all customers and payments. Restrict access there, for
> example by assigning the application to a group.

## Configuration

All settings are environment variables, see [`.env.example`](.env.example).

### Required

| Variable | Description |
|---|---|
| `APP_URL` | Public URL of the app, no trailing slash |
| `OIDC_ISSUER_URL` | Issuer URL (discovery via `/.well-known/openid-configuration`) |
| `OIDC_CLIENT_ID` | Client ID |

### Optional

| Variable | Default | Description |
|---|---|---|
| `OIDC_CLIENT_SECRET` | – | Sent as `client_secret_post`. Empty = public client (PKCE only) |
| `OIDC_PROVIDER_NAME` | `OIDC` | Label of the login button |
| `OIDC_SCOPES` | `openid profile email` | Requested scopes |
| `SESSION_TTL_HOURS` | `168` | Fixed session lifetime; afterwards users sign in again at the provider |
| `APPRISE_URL` | – | Apprise notify address, can be overridden in the settings |
| `TZ` | `UTC` | Time zone for expiry dates and reminders |
| `PORT` | `8080` | Listen port |
| `DB_PATH` | `/data/subscription-planer.sqlite` (image) | SQLite file |

## Features

### Subscriptions and customers

- Subscriptions are grouped by remaining time or by month, with count and total per group, and can be filtered by term, type, tag and open payments, and sorted by expiry,
  name or price. The "Filter" button opens these options; active filters are listed below the search and can be removed one by one.
  The choice is kept per browser. On wide screens the buttons above the bars ("heute", "30", "60 Tage") filter by expiry within that
  many days; a second click clears the filter.
- The length of a bar is the remaining time, a full bar being the subscription that runs longest. The bars are red from 30 days before expiry, amber from 60 days and blue before that. Expired subscriptions are hatched.
- Search covers name, username, email, phone, subscription type and its tags. The customer list has its own search and shows on
  request only customers without an active subscription.
- A customer has a name, email, phone and note. The name is optional; without one the username is shown. A customer can have several
  subscriptions. Each subscription has its own
  username. Subscription types carry a default price and term, and optional tags
  that the reminder and WhatsApp texts can use as `{tags}`.
- Customers can be linked: a customer can be marked as referred by another one, and a subscription as managed by another
  customer. Both customers show the link, and searching for the manager also finds the subscriptions they manage.
- Phone numbers open the chat in WhatsApp on phones and computers, with a message prepared from a template in the
  settings. Numbers without a country code are treated as German.
- A renewal suggests the new date, price and payment date and is saved as paid or open. It can be undone.
- Ended subscriptions stay in the history but no longer trigger reminders.

### Payments and revenue

- Every term has its own amount and payment status.
- A forecast shows the expected revenue of twelve months if every active subscription is renewed at its current price.
  Renewals already made stay in the month in which the subscription was due.
- Revenue is counted by payment date, per month and year. Imported terms marked as paid have no payment date and are
  listed separately.
- Revenue and forecast can be searched and filtered by term, type and tag of the subscription. This choice is not saved.

### Reminders

- Any number of days before or after expiry, with optional days per subscription.
- Time of day, title, text, Apprise tag and direct targets are configurable. Several due subscriptions can be sent as
  one message.
- Each point in time is sent once per subscription and expiry date. If sending fails, the app tries again after
  15 minutes.

`APPRISE_URL` can point to a stored Apprise configuration (`http://apprise:8000/notify/<key>`) or to the stateless
address (`http://apprise:8000/notify/`). The stateless address needs direct targets in the settings.

### Import

Paste a note or choose a text file. Lines separated by semicolon, comma, tab, vertical bar or dash are recognized, and
so are blocks with one field per line. The preview shows the detected columns before anything is saved.
Rows with the same name and email become one customer with several subscriptions. Everything that fits no other field
goes into the note of the subscription. Importing the same list again only fills in missing notes.

## Operation

### Single instance

Run exactly one instance. SQLite, the reminder schedule and the in-memory login state do not support several. A
restart only aborts logins that are in progress.

### Backup

Do not simply copy the live SQLite file. Use one of these instead:

- `sqlite3 /data/subscription-planer.sqlite ".backup /backup/subscription-planer.sqlite"`
- [Litestream](https://litestream.io/)
- volume snapshots

### Health check

`GET /healthz` answers without a login and reports whether the database is reachable.

## Development

| Path | Content |
|---|---|
| `src/` | API, login, reminders and storage, Node.js with Express and the built-in `node:sqlite` |
| `public/` | Interface in plain JavaScript, no build step |
| `test/` | API, import, reminders and an end-to-end OIDC login |

Run the tests with `npm test`.

## Technical details

### Login flow

1. `GET /api/auth/oidc/initiate` redirects to the provider (Authorization Code with PKCE S256, state and nonce). A
   short-lived cookie binds the flow to the browser that started it.
2. The provider calls `GET /api/auth/oidc/callback`, the server redeems the code and sets the session as an HttpOnly
   cookie. Only a hash of the session token is stored.
3. `POST /api/auth/logout` ends the session, also for copies of the cookie.

### Security

- Cookies with `HttpOnly` and `SameSite=Lax`
- CSRF protection: state-changing requests need the `X-Abo-Client` header
- Open-redirect protection on login
- Content Security Policy: scripts only from the app itself
- Parameterized SQL
