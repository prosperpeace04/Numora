import { verifyAuth } from './_lib/verify-auth.js';
import { sql } from './_lib/db.js';
import { checkFullName, checkUsername, checkBirthdate } from './_lib/validate.js';

// POST /api/create-profile
// Body: { username, fullName, birthdate }  (birthdate as "YYYY-MM-DD")
//
// Neon Auth only stores the email and password. This creates the matching row
// in OUR users table with what the numbers are worked out from: the real full
// name and the birthdate. Both are required, because the readings depend on
// them. New profiles start with notifications ON.
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authUser = await verifyAuth(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const body = req.body || {};
  const username = checkUsername(body.username);
  if (username.error) return res.status(400).json({ error: username.error });
  const fullName = checkFullName(body.fullName);
  if (fullName.error) return res.status(400).json({ error: fullName.error });
  const birthdate = checkBirthdate(body.birthdate);
  if (birthdate.error) return res.status(400).json({ error: birthdate.error });

  try {
    // ON CONFLICT so a retry (e.g. refreshing mid-flow) does not fail. A retry
    // updates the details but leaves the notification choice alone.
    await sql`
      INSERT INTO users (id, username, full_name, birthdate, push_opt_in)
      VALUES (${authUser.userId}, ${username.value}, ${fullName.value}, ${birthdate.value}, true)
      ON CONFLICT (id) DO UPDATE
      SET username = EXCLUDED.username,
          full_name = EXCLUDED.full_name,
          birthdate = EXCLUDED.birthdate
    `;

    // for the admin dashboard's signups-per-day chart
    await sql`INSERT INTO events (user_id, event_type) VALUES (${authUser.userId}, 'signup')`;

    return res.status(200).json({ success: true });
  } catch (error) {
    if (error && (error.code === '23505' || /duplicate key/i.test(String(error.message)))) {
      return res.status(409).json({ error: 'That username is already taken. Please choose another one.' });
    }
    console.error('create-profile error:', error);
    return res.status(500).json({ error: 'Failed to save profile' });
  }
}
