// Anmeldeseite: schickt Benutzername und Passwort an /api/login, der Server setzt ein Sitzungs-Cookie.
'use strict';
const form = document.getElementById('login-form');
const msg = document.getElementById('login-msg');
const btn = document.getElementById('login-btn');
form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  msg.textContent = '';
  btn.disabled = true;
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
      body: JSON.stringify({ username: document.getElementById('u').value, password: document.getElementById('p').value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
    // Zurück zur aufgerufenen Seite, aber nur zu eigenen .html-Seiten (Schutz vor Umleitung auf fremde Adressen)
    const next = new URLSearchParams(location.search).get('next') || '';
    location.href = (/^\/[A-Za-z0-9_-]+\.html$/.test(next) ? next : '/') + (location.hash || '');
  } catch (e) {
    msg.textContent = e.message;
    document.getElementById('p').select();
  } finally {
    btn.disabled = false;
  }
});
