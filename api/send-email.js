import { verifyAdmin } from './_lib/admin-auth.js';
import { sql } from './_lib/db.js';
import { sendMails } from './_lib/smtp.js';
import { buildEmail, cleanName, KINDS } from './_lib/email-template.js';

// POST /api/send-email        Header: X-Admin-Password
//   { action: 'status' }
//   { action: 'preview', kind, name, verified }
//   { action: 'send', recipients: [{ email, name, kind, verified }] }   (at most 3 per request)
//
// Sends the Numora emails (logo, button, signature) through your own Gmail.
// Needs two settings in Vercel: GMAIL_USER (the Gmail address) and
// GMAIL_APP_PASSWORD (a Google "app password", not your normal password).
// People are emailed in small groups because a Vercel function must finish
// quickly; the admin page keeps asking until everyone has been done.

const MAX_PER_REQUEST = 3;
const DAILY_LIMIT = 400; // stays well under what a personal Gmail may send in a day

const settings = () => ({
  user: (process.env.GMAIL_USER || '').trim(),
  pass: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''), // Google shows it in groups of four
  fromName: (process.env.EMAIL_FROM_NAME || 'Numora').trim(),
  signer: (process.env.EMAIL_SIGNER || 'Juwon').trim(),
});

async function sentToday() {
  try {
    const rows = await sql`SELECT COUNT(*)::int AS count FROM events WHERE event_type = 'email_sent' AND created_at > now() - interval '24 hours'`;
    return rows[0].count;
  } catch (error) {
    console.error('send-email: could not count today\'s emails:', error);
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!verifyAdmin(req)) return res.status(401).json({ error: 'Unauthorized' });

  const body = req.body || {};
  const cfg = settings();
  const origin = (process.env.APP_URL || `https://${req.headers.host}`).replace(/\/$/, '');
  const link = origin + '/';
  const logoUrl = origin + '/email-logo.png';

  if (body.action === 'status') {
    return res.status(200).json({ configured: !!(cfg.user && cfg.pass), from: cfg.user || null, sentToday: await sentToday(), limit: DAILY_LIMIT });
  }

  if (body.action === 'preview') {
    if (!KINDS.includes(body.kind)) return res.status(400).json({ error: 'Unknown email type.' });
    const mail = buildEmail({ kind: body.kind, name: body.name || 'Adaeze', verified: body.verified, link, logoUrl, signer: cfg.signer });
    return res.status(200).json(mail);
  }

  if (body.action !== 'send') return res.status(400).json({ error: 'Unknown action.' });

  if (!cfg.user || !cfg.pass) {
    return res.status(400).json({ error: 'Email sending is not set up yet. Add GMAIL_USER and GMAIL_APP_PASSWORD in Vercel, then redeploy.' });
  }
  const list = Array.isArray(body.recipients) ? body.recipients : [];
  if (list.length < 1 || list.length > MAX_PER_REQUEST) {
    return res.status(400).json({ error: 'Send between 1 and ' + MAX_PER_REQUEST + ' people at a time.' });
  }
  for (const r of list) {
    const email = typeof (r && r.email) === 'string' ? r.email.trim() : '';
    if (email.length > 254 || !/^[^\s<>"',;()]+@[^\s<>"',;()]+\.[^\s<>"',;()]+$/.test(email)) {
      return res.status(400).json({ error: 'One of the addresses is not a valid email: ' + String(r && r.email).slice(0, 60) });
    }
    if (!KINDS.includes(r.kind)) return res.status(400).json({ error: 'Unknown email type.' });
  }

  const already = await sentToday();
  if (already !== null && already + list.length > DAILY_LIMIT) {
    return res.status(429).json({ error: 'Daily limit reached (' + already + ' sent in the last 24 hours, limit ' + DAILY_LIMIT + '). Try again tomorrow.' });
  }

  const messages = list.map((r) => {
    const mail = buildEmail({ kind: r.kind, name: cleanName(r.name), verified: r.verified, link, logoUrl, signer: cfg.signer });
    return { to: r.email.trim(), subject: mail.subject, text: mail.text, html: mail.html };
  });

  let results;
  try {
    results = await sendMails({ user: cfg.user, pass: cfg.pass, fromName: cfg.fromName, messages });
  } catch (error) {
    // the connection or the login failed, so nothing was sent
    console.error('send-email: could not send:', error);
    return res.status(502).json({ error: String(error.message || error).slice(0, 300), results: messages.map((m) => ({ email: m.to, ok: false, error: 'Not sent.' })) });
  }

  for (const r of results) {
    if (r.ok) {
      try { await sql`INSERT INTO events (user_id, event_type) VALUES (NULL, 'email_sent')`; } catch (e) { /* the count is only a safety net */ }
    }
  }
  return res.status(200).json({
    sent: results.filter((r) => r.ok).length,
    results: results.map((r) => ({ email: r.to, ok: r.ok, unknown: r.unknown || false, error: r.error })),
    sentToday: already === null ? null : already + results.filter((r) => r.ok).length,
  });
}
