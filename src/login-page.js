const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const BARS = [0, 5, 11, 22, 31, 46, 58, 73, 88, 100];
const bars = BARS.map((w, i) => `<i class="${w === 0 ? "over" : w < 10 ? "soon" : ""}" style="--w:${w}%;--i:${i}"></i>`).join("");

export const loginPage = ({ providerName, error, loggedOut, redirect }) => `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Anmelden – Subscription-Planer</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
</head>
<body class="login">
<div class="login-bars" aria-hidden="true">${bars}</div>
<main>
<img src="/icon.svg" alt="" width="56" height="56">
<h1>Subscription-Planer</h1>
<p class="soft">Abos, Laufzeiten und Zahlungen an einem Ort.</p>
${error ? `<p class="login-note problem" role="alert">${escape(error)}</p>` : ""}
${loggedOut ? `<p class="login-note" role="status">Du bist abgemeldet.</p>` : ""}
<a class="button primary" href="/api/auth/oidc/initiate?redirect=${escape(encodeURIComponent(redirect))}">Mit ${escape(providerName)} anmelden</a>
</main>
</body>
</html>`;
