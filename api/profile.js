import { verifyAuth } from './_lib/verify-auth.js';
import { sql } from './_lib/db.js';
import { getFullProfile } from './_lib/calculations.js';
import { checkFullName } from './_lib/validate.js';

const toDay = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));

// A person who has an account but no profile row. If they gave their details at
// sign-up, /api/pending-profile saved them on our server: attach them now.
//  - verified email  -> the profile is created automatically
//  - not verified yet, or the username was taken meanwhile -> nothing is
//    created, but the details are handed back so the form can be pre-filled
async function completeFromPending(userId) {
  try {
    const account = await sql`SELECT email, "emailVerified" AS verified FROM neon_auth."user" WHERE id = ${userId}`;
    if (account.length === 0 || !account[0].email) return { created: false };
    const email = String(account[0].email).toLowerCase();
    const found = await sql`
      SELECT username, full_name, birthdate FROM pending_profiles
      WHERE email = ${email} AND created_at > now() - interval '30 days'
    `;
    if (found.length === 0) return { created: false };
    const p = found[0];
    const hint = { username: p.username, fullName: p.full_name, birthdate: toDay(p.birthdate) };
    if (!account[0].verified) return { created: false, pending: hint };
    try {
      await sql`
        INSERT INTO users (id, username, full_name, birthdate, push_opt_in)
        VALUES (${userId}, ${p.username}, ${p.full_name}, ${p.birthdate}, true)
        ON CONFLICT (id) DO NOTHING
      `;
    } catch (error) {
      // most likely the username was taken in the meantime: let them pick another
      console.error('completeFromPending insert failed:', error);
      return { created: false, pending: hint };
    }
    await sql`DELETE FROM pending_profiles WHERE email = ${email}`;
    try { await sql`INSERT INTO events (user_id, event_type) VALUES (${userId}, 'signup')`; } catch (e) { /* optional */ }
    return { created: true };
  } catch (error) {
    console.error('completeFromPending failed:', error);
    return { created: false };
  }
}

// GET /api/profile
// Returns the signed-in user's saved record (username, birthdate, etc.)
// plus their full calculated numerology profile — this is what the
// dashboard's Profile tab should call instead of using hardcoded numbers.
export default async function handler(req, res) {
  const authUser = await verifyAuth(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (req.method === 'PATCH') {
    const { numerologySystem, pushOptIn, fullName } = req.body || {};

    if (numerologySystem === undefined && pushOptIn === undefined && fullName === undefined) {
      return res.status(400).json({ error: 'Provide numerologySystem, pushOptIn and/or fullName' });
    }
    if (numerologySystem !== undefined && !['pythagorean', 'chaldean'].includes(numerologySystem)) {
      return res.status(400).json({ error: 'numerologySystem must be "pythagorean" or "chaldean"' });
    }
    if (pushOptIn !== undefined && typeof pushOptIn !== 'boolean') {
      return res.status(400).json({ error: 'pushOptIn must be a boolean' });
    }
    let cleanName;
    if (fullName !== undefined) {
      const checked = checkFullName(fullName);
      if (checked.error) return res.status(400).json({ error: checked.error });
      cleanName = checked.value;
    }

    try {
      // RETURNING tells us whether a profile row really exists. Before, an
      // account with no profile got "success" while nothing was saved.
      let found = true;
      if (numerologySystem !== undefined) {
        const r = await sql`UPDATE users SET numerology_system = ${numerologySystem} WHERE id = ${authUser.userId} RETURNING id`;
        if (r.length === 0) found = false;
      }
      if (pushOptIn !== undefined) {
        const r = await sql`UPDATE users SET push_opt_in = ${pushOptIn} WHERE id = ${authUser.userId} RETURNING id`;
        if (r.length === 0) found = false;
      }
      if (cleanName !== undefined) {
        const r = await sql`UPDATE users SET full_name = ${cleanName} WHERE id = ${authUser.userId} RETURNING id`;
        if (r.length === 0) found = false;
      }
      if (!found) {
        return res.status(404).json({ error: 'Profile not found. Finish setting up first.' });
      }
      return res.status(200).json({ success: true });
    } catch (error) {
      console.error('profile PATCH error:', error);
      return res.status(500).json({ error: 'Failed to update your details' });
    }
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const load = () => sql`
      SELECT username, full_name, birthdate, profile_picture_url, numerology_system, push_opt_in
      FROM users
      WHERE id = ${authUser.userId}
    `;
    let rows = await load();
    let hint;

    if (rows.length === 0) {
      // Signed up via Neon Auth but the profile was never saved. If they gave
      // their details at sign-up, finish it now, with nothing for them to retype.
      const done = await completeFromPending(authUser.userId);
      if (done.created) rows = await load();
      else hint = done.pending;
    }

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Profile not found. Complete sign-up first.', pending: hint });
    }

    const user = rows[0];
    const birthdate = new Date(user.birthdate);
    const system = user.numerology_system || 'pythagorean';
    const numbers = getFullProfile(birthdate, user.full_name, new Date(), system);

    // keep a lightweight record of app activity for the admin CMS
    await sql`UPDATE users SET last_active_at = now() WHERE id = ${authUser.userId}`;

    return res.status(200).json({
      username: user.username,
      fullName: user.full_name,
      birthdate: user.birthdate,
      profilePictureUrl: user.profile_picture_url,
      numerologySystem: system,
      // notifications are ON unless the person turned them off
      pushOptIn: user.push_opt_in !== false,
      numbers,
    });
  } catch (error) {
    console.error('profile GET error:', error);
    return res.status(500).json({ error: 'Failed to load profile' });
  }
}
