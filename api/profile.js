import { verifyAuth } from './_lib/verify-auth.js';
import { sql } from './_lib/db.js';
import { getFullProfile } from './_lib/calculations.js';
import { checkFullName } from './_lib/validate.js';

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
    const rows = await sql`
      SELECT username, full_name, birthdate, profile_picture_url, numerology_system, push_opt_in
      FROM users
      WHERE id = ${authUser.userId}
    `;

    if (rows.length === 0) {
      // Signed up via Neon Auth but create-profile was never called/finished
      return res.status(404).json({ error: 'Profile not found. Complete sign-up first.' });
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
