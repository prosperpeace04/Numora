// Shared checks for the details a person gives us. Used by create-profile.js
// and profile.js so the rules are the same everywhere. No outside imports,
// so it can be tested on its own.

export function checkFullName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2 || name.length > 80 || !/\p{L}/u.test(name)) {
    return { error: 'Please enter your full name as it appears on your birth certificate.' };
  }
  return { value: name };
}

export function checkUsername(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name.length < 2 || name.length > 30) {
    return { error: 'Please choose a username of 2 to 30 characters.' };
  }
  return { value: name };
}

export function checkBirthdate(value, now = new Date()) {
  const bad = { error: 'Please enter a valid birthdate.' };
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return bad;
  const d = new Date(value + 'T00:00:00Z');
  // the round trip rejects impossible dates such as 2005-02-31
  if (isNaN(d) || d.toISOString().slice(0, 10) !== value) return bad;
  if (d > now || d.getUTCFullYear() < 1900) return bad;
  return { value };
}
