import { sql } from './_lib/db.js';
import { checkFullName, checkUsername, checkBirthdate } from './_lib/validate.js';

// POST /api/pending-profile
// Body: { email, userId, username, fullName, birthdate }
//
// Called by the sign-up page the moment an account is created, BEFORE the email
// code is entered, because the person is not signed in yet. It keeps their
// details safely on our server. The first time they sign in, on any phone or
// browser, /api/profile attaches these details to their account automatically,
// so nothing depends on the one phone staying open at the right moment.
//
// Only accepted for an account that exists, is not verified yet, and was created
// in the last 2 hours. Always answers {ok:true} for valid details, so it cannot
// be used to find out which emails have accounts.
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email.' });
  }
  const username = checkUsername(body.username);
  if (username.error) return res.status(400).json({ error: username.error });
  const fullName = checkFullName(body.fullName);
  if (fullName.error) return res.status(400).json({ error: fullName.error });
  const birthdate = checkBirthdate(body.birthdate);
  if (birthdate.error) return res.status(400).json({ error: birthdate.error });

  try {
    const account = await sql`
      SELECT id FROM neon_auth."user"
      WHERE lower(email) = ${email}
        AND "emailVerified" = false
        AND "createdAt" > now() - interval '2 hours'
    `;
    // if the page sent the account id, it must be the same account
    const genuine = account.length === 1 && (!body.userId || String(body.userId) === String(account[0].id));
    if (genuine) {
      await sql`
        INSERT INTO pending_profiles (email, username, full_name, birthdate)
        VALUES (${email}, ${username.value}, ${fullName.value}, ${birthdate.value})
        ON CONFLICT (email) DO UPDATE
        SET username = EXCLUDED.username,
            full_name = EXCLUDED.full_name,
            birthdate = EXCLUDED.birthdate,
            created_at = now()
      `;
      // tidy: nothing waits longer than 30 days
      await sql`DELETE FROM pending_profiles WHERE created_at < now() - interval '30 days'`;
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('pending-profile error:', error);
    return res.status(500).json({ error: 'Could not save details' });
  }
}
