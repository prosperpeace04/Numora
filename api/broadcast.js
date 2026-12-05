import { verifyAdmin } from './_lib/admin-auth.js';
import { sql } from './_lib/db.js';
import { sendPushToUsers } from './_lib/onesignal.js';

// POST /api/broadcast        Header: X-Admin-Password        Body: { message }
// Sends a push notification to everyone who has not switched notifications
// off, with a link that opens Numora when they tap it.
//
// Notifications are ON by default, so people without a saved choice are
// included. A person only receives it if their phone has allowed notifications
// and signed in to Numora at least once; OneSignal skips everyone else.
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!verifyAdmin(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const message = typeof (req.body || {}).message === 'string' ? req.body.message.trim() : '';
  const testEmail = typeof (req.body || {}).email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (message.length < 1 || message.length > 140) {
    return res.status(400).json({ error: 'The message must be between 1 and 140 characters.' });
  }

  let ids;
  if (testEmail) {
    // A test to one person, so you can check delivery on your own phone first.
    // It ignores that person's on/off setting because you asked for it.
    try {
      const rows = await sql`SELECT id FROM neon_auth."user" WHERE lower(email) = ${testEmail}`;
      if (rows.length === 0) return res.status(404).json({ error: 'No account with that email.' });
      ids = [rows[0].id];
    } catch (error) {
      console.error('broadcast test lookup failed:', error);
      return res.status(500).json({ error: 'Could not look that email up.' });
    }
  } else try {
    // every account, except people who turned notifications off
    const rows = await sql`
      SELECT a.id FROM neon_auth."user" a
      LEFT JOIN users p ON p.id = a.id
      WHERE COALESCE(p.push_opt_in, true) = true
    `;
    ids = rows.map((r) => r.id);
  } catch (error) {
    console.error('broadcast: neon_auth read failed, using the users table:', error);
    try {
      const rows = await sql`SELECT id FROM users WHERE push_opt_in IS NOT FALSE`;
      ids = rows.map((r) => r.id);
    } catch (error2) {
      console.error('broadcast: could not read recipients:', error2);
      return res.status(500).json({ error: 'Could not read who to send to.' });
    }
  }

  if (ids.length === 0) {
    return res.status(200).json({ sent: false, targeted: 0, reason: 'Nobody has notifications switched on.' });
  }

  const link = (process.env.APP_URL || `https://${req.headers.host}`).replace(/\/$/, '') + '/';

  try {
    const results = await sendPushToUsers(ids, message, { url: link, title: 'Numora' });
    // OneSignal can answer "ok" and still send nothing: then there is no id
    const delivered = results.filter((r) => r && r.id);
    const problems = results.flatMap((r) => (r && r.errors ? [].concat(r.errors) : []));
    try {
      await sql`INSERT INTO events (user_id, event_type) VALUES (NULL, 'broadcast')`;
    } catch (e) { /* the log is optional */ }

    return res.status(200).json({
      sent: delivered.length > 0,
      targeted: ids.length,
      link,
      problems: problems.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).slice(0, 5),
    });
  } catch (error) {
    console.error('broadcast error:', error);
    return res.status(500).json({ error: String(error.message || error).slice(0, 300) });
  }
}
