const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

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
<main>
<h1>Subscription-Planer</h1>
${error ? `<p class="problem" role="alert">${escape(error)}</p>` : ""}
${loggedOut ? "<p>Du bist abgemeldet.</p>" : ""}
<a class="button primary" href="/api/auth/oidc/initiate?redirect=${escape(encodeURIComponent(redirect))}">Mit ${escape(providerName)} anmelden</a>
</main>
</body>
</html>`;
