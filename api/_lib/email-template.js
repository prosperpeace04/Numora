// The Numora emails: logo, one clear button, and a signature. Built with tables
// and inline styles because email apps ignore most modern web code. Every email
// also carries a plain-text version, which email filters like to see.

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const KINDS = ['daily', 'no_profile', 'no_name'];

// first word only, no control characters, not too long
export function cleanName(value) {
  const first = String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().split(/\s+/)[0] || '';
  return first.slice(0, 40);
}

const CONTENT = {
  daily: (name) => ({
    subject: name ? 'Check your number today, ' + name : 'Check your number today',
    heading: 'Check your number today',
    paragraphs: ['You created a Numora account, and your numbers are ready.', 'Your number today and your calendar are waiting for you.'],
    button: 'Check my number',
  }),
  no_profile: () => ({
    subject: 'Numora: please add your birthdate and real name',
    heading: 'One more step to see your numbers',
    paragraphs: [
      'Your Numora account is ready, but your numbers are worked out from your birthdate and your real full name, and we are missing them.',
      'Tap the button and sign in. You will see a short form asking for your username, your real full name (as on your birth certificate) and your birthdate. Fill it in and your numbers will appear straight away.',
    ],
    button: 'Finish my profile',
  }),
  no_name: () => ({
    subject: 'Numora: please add your real name',
    heading: 'One more step to see your numbers',
    paragraphs: [
      'Your Numora profile is saved, but we are missing your real full name, so your Expression, Soul Urge and Personality numbers cannot be worked out yet.',
      'Tap the button and sign in. At the top of your Profile you will see a box asking for your full name (as on your birth certificate). Type it, tap Save my name, and your numbers will appear.',
    ],
    button: 'Add my name',
  }),
};

const CODE_NOTE = 'If it asks for a 6 digit code, enter the code from your email (check your spam folder too). You can also tap "Get a new code" on the sign in page.';

export function buildEmail({ kind, name, verified = true, link, logoUrl, signer = 'Juwon', brand = 'Numora' }) {
  if (!CONTENT[kind]) throw new Error('Unknown email type: ' + kind);
  const first = cleanName(name);
  const c = CONTENT[kind](first);
  const paragraphs = [...c.paragraphs];
  if (verified === false && kind !== 'daily') paragraphs.push(CODE_NOTE);
  const hello = first ? 'Hello ' + first + ',' : 'Hello,';
  const footer = 'You are receiving this because you created a ' + brand + ' account. Reply to this email if you need any help.';

  const text = [hello, '', ...paragraphs.flatMap((p) => [p, '']), c.button + ': ' + link, '', 'Warm regards,', signer, brand, '', '--', footer].join('\n');

  const body = paragraphs.map(esc).join('<br><br>');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(c.heading)}</title></head>
<body style="margin:0;padding:0;background:#F4EEEA;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4EEEA;"><tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#FFFFFF;border:1px solid #E7DAD3;border-radius:14px;">
    <tr><td align="center" style="padding:30px 32px 8px;"><img src="${esc(logoUrl)}" width="88" alt="${esc(brand)}" style="display:block;border:0;height:auto;"></td></tr>
    <tr><td style="padding:10px 40px 0;"><div style="height:1px;line-height:1px;background:#E7DAD3;">&nbsp;</div></td></tr>
    <tr><td style="padding:26px 40px 0;font-family:Georgia,'Times New Roman',serif;font-size:27px;line-height:1.25;color:#171717;">${esc(c.heading)}</td></tr>
    <tr><td style="padding:14px 40px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6;color:#3A3A3A;">${esc(hello)}<br><br>${body}</td></tr>
    <tr><td style="padding:26px 40px 0;"><a href="${esc(link)}" style="display:inline-block;background:#A65D46;color:#FFFFFF;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;text-decoration:none;padding:14px 28px;border-radius:10px;">${esc(c.button)}</a></td></tr>
    <tr><td style="padding:14px 40px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#777777;">Button not working? Open this link: <a href="${esc(link)}" style="color:#A65D46;">${esc(link)}</a></td></tr>
    <tr><td style="padding:30px 40px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#3A3A3A;">Warm regards,<br><span style="font-family:Georgia,'Times New Roman',serif;font-size:19px;font-weight:bold;color:#171717;">${esc(signer)}</span><br><span style="color:#A65D46;font-weight:bold;">${esc(brand)}</span></td></tr>
    <tr><td style="padding:26px 40px 30px;"><div style="height:1px;line-height:1px;background:#E7DAD3;margin-bottom:14px;">&nbsp;</div><div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#8A8A8A;">${esc(footer)}</div></td></tr>
  </table>
</td></tr></table>
</body></html>`;

  return { subject: c.subject, text, html };
}
