import tls from 'node:tls';
import crypto from 'node:crypto';

// A small, careful mail sender for Gmail (or any SMTP server that offers a
// secure connection on port 465 and AUTH PLAIN). It sends each message
// separately, so every person gets their own email with their own name, and
// one bad address never stops the rest.

const CRLF = '\r\n';
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const wrap76 = (s) => s.replace(/(.{76})/g, '$1' + CRLF);
const hasNonAscii = (s) => /[^\x20-\x7E]/.test(s);
const oneLine = (s) => String(s == null ? '' : s).replace(/[\r\n]+/g, ' ');
const encodeWord = (s) => (hasNonAscii(s) ? '=?UTF-8?B?' + b64(s) + '?=' : s);
const validAddress = (a) => /^[^\s<>"',;()]+@[^\s<>"',;()]+\.[^\s<>"',;()]+$/.test(String(a));

export function buildMime({ fromName, fromEmail, replyTo, to, subject, text, html, domain }) {
  const boundary = 'numora_' + crypto.randomBytes(12).toString('hex');
  const name = fromName ? (hasNonAscii(fromName) ? encodeWord(fromName) : '"' + fromName.replace(/(["\\])/g, '\\$1') + '"') : '';
  const part = (type, body) =>
    ['--' + boundary, 'Content-Type: ' + type + '; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap76(b64(body)).replace(/\r\n$/, '')].join(CRLF);
  return [
    'Date: ' + new Date().toUTCString().replace('GMT', '+0000'),
    'From: ' + (name ? name + ' ' : '') + '<' + fromEmail + '>',
    'Reply-To: ' + (replyTo || fromEmail),
    'To: <' + oneLine(to) + '>',
    'Subject: ' + encodeWord(oneLine(subject)),
    'Message-ID: <' + crypto.randomBytes(16).toString('hex') + '@' + (domain || 'numora') + '>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"',
    '',
    part('text/plain', text),
    part('text/html', html),
    '--' + boundary + '--',
    '',
  ].join(CRLF);
}

// "dot stuffing": a line that starts with "." must be doubled inside DATA
const stuff = (data) => data.replace(/\r\n\./g, CRLF + '..').replace(/^\./, '..');

/**
 * Sends several messages over ONE secure connection.
 * messages: [{ to, subject, text, html }]
 * Returns one result per message: { to, ok, error? }
 * Throws only if the connection or the login fails (then nothing was sent).
 */
export async function sendMails({ host = 'smtp.gmail.com', port = 465, user, pass, fromName, messages, rejectUnauthorized = true, timeoutMs = 15000 }) {
  if (!user || !pass) throw new Error('Email is not set up: GMAIL_USER or GMAIL_APP_PASSWORD is missing.');

  const socket = tls.connect({ host, port, servername: host, rejectUnauthorized });
  socket.setEncoding('utf8');

  let buffer = '';
  let waiting = null;
  let failure = null;
  const fail = (err) => { failure = failure || err; if (waiting) { const w = waiting; waiting = null; w.reject(failure); } };
  socket.on('error', (e) => fail(new Error('Could not reach the mail server: ' + e.message)));
  socket.on('close', () => fail(new Error('The mail server closed the connection.')));
  socket.on('data', (chunk) => { buffer += chunk; flush(); });

  // a reply ends at the first line that looks like "250 text" (code, then a space)
  function flush() {
    if (!waiting) return;
    const lines = buffer.split('\r\n');
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) {
        const reply = { code: parseInt(lines[i].slice(0, 3), 10), text: lines.slice(0, i + 1).join('\n') };
        buffer = lines.slice(i + 1).join('\r\n');
        const w = waiting; waiting = null; clearTimeout(w.timer); w.resolve(reply);
        return;
      }
    }
  }
  function reply() {
    return new Promise((resolve, reject) => {
      if (failure) return reject(failure);
      const timer = setTimeout(() => { waiting = null; reject(new Error('The mail server did not answer in time.')); socket.destroy(); }, timeoutMs);
      waiting = { resolve, reject: (e) => { clearTimeout(timer); reject(e); }, timer };
      flush();
    });
  }
  async function command(line, expect) {
    if (line !== null) socket.write(line + CRLF);
    const r = await reply();
    if (!expect.includes(r.code)) { const err = new Error(r.text); err.code = r.code; throw err; }
    return r;
  }

  const results = [];
  try {
    try {
      await new Promise((resolve, reject) => { socket.once('secureConnect', resolve); socket.once('error', reject); });
    } catch (e) {
      throw new Error('Could not reach the mail server: ' + String(e.message || e));
    }
    await command(null, [220]);
    await command('EHLO numora.app', [250]);
    try {
      await command('AUTH PLAIN ' + b64('\0' + user + '\0' + pass), [235]);
    } catch (e) {
      throw new Error('The mail server refused the login. Check GMAIL_USER and the app password. (' + String(e.message).replace(/\s+/g, ' ').slice(0, 160) + ')');
    }

    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!validAddress(m.to)) { results.push({ to: m.to, ok: false, error: 'That does not look like an email address.' }); continue; }
      let handedOver = false;
      try {
        await command('MAIL FROM:<' + user + '>', [250]);
        await command('RCPT TO:<' + m.to + '>', [250, 251]);
        await command('DATA', [354]);
        const mime = buildMime({ fromName, fromEmail: user, to: m.to, subject: m.subject, text: m.text, html: m.html, domain: user.split('@')[1] });
        socket.write(stuff(mime) + CRLF + '.' + CRLF);
        handedOver = true;
        await command(null, [250]);
        results.push({ to: m.to, ok: true });
      } catch (e) {
        const broken = failure || socket.destroyed;
        if (broken) {
          // the connection is gone: this one and everyone after it were NOT sent
          const why = (failure && failure.message) || String(e.message || 'The connection was lost.');
          if (handedOver) {
            // the mail server got it but never confirmed: it may or may not have been sent
            results.push({ to: m.to, ok: false, unknown: true, error: 'No confirmation from the mail server, so this one may or may not have been sent. Do not resend it automatically.' });
          } else {
            results.push({ to: m.to, ok: false, error: why });
          }
          for (let j = i + 1; j < messages.length; j++) results.push({ to: messages[j].to, ok: false, error: why });
          break;
        }
        results.push({ to: m.to, ok: false, error: String(e.message).replace(/\s+/g, ' ').slice(0, 200) });
        try { await command('RSET', [250]); } catch (e2) { /* the next message will show if the connection is gone */ }
      }
    }
    try { socket.write('QUIT' + CRLF); } catch (e) { /* already closing */ }
  } finally {
    socket.end();
  }
  return results;
}
