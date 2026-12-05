import { auth } from './auth-client.js';

let mode = 'signup';      // 'signup' | 'signin'
let pendingEmail = '';    // the email being verified
let resendUntil = 0;      // time before which another code cannot be requested
let resendTimer = null;

const $ = (id) => document.getElementById(id);
const todayStr = () => new Date().toISOString().slice(0, 10);

function readPending() {
  try { return JSON.parse(localStorage.getItem('numora_pending_profile') || '{}'); } catch (e) { return {}; }
}

window.setMode = function (newMode) {
  mode = newMode;
  $('tab-signup').classList.toggle('active', mode === 'signup');
  $('tab-signin').classList.toggle('active', mode === 'signin');
  $('signup-fields').style.display = mode === 'signup' ? 'block' : 'none';
  $('auth-submit').textContent = mode === 'signup' ? 'Create Account' : 'Sign In';
  $('auth-error').textContent = '';
  $('auth-error').style.color = '';
};

function showVerifyStep(email, info) {
  pendingEmail = email;
  $('step-auth').classList.add('hidden');
  $('step-verify').classList.remove('hidden');
  $('otp-info').textContent = info || ('Enter the 6-digit code we sent to ' + email + '.');
  $('otp-error').textContent = '';
  $('otp-code').value = '';
}

window.backToAuth = function () {
  $('step-verify').classList.add('hidden');
  $('step-auth').classList.remove('hidden');
};

// ---- asking for a new code (Neon: sendVerificationEmail, codes last 15 minutes) ----
function startResendCooldown(seconds) {
  resendUntil = Date.now() + seconds * 1000;
  clearInterval(resendTimer);
  const btn = $('resend-btn');
  const tick = () => {
    const left = Math.ceil((resendUntil - Date.now()) / 1000);
    if (left <= 0) {
      clearInterval(resendTimer);
      btn.disabled = false; btn.style.opacity = ''; btn.textContent = 'Send a new code';
    } else {
      btn.disabled = true; btn.style.opacity = '0.6'; btn.textContent = 'Send a new code (' + left + 's)';
    }
  };
  tick();
  resendTimer = setInterval(tick, 1000);
}

async function sendNewCode(email) {
  if (Date.now() < resendUntil) return { ok: false, message: 'Please wait a moment before asking for another code.' };
  if (typeof auth.sendVerificationEmail !== 'function') {
    return { ok: false, message: 'Sending a new code is not available right now. Please contact the Numora team.' };
  }
  try {
    // Verified against Neon's documentation, "Resending verification emails":
    // https://neon.com/docs/auth/guides/email-verification
    const { error } = await auth.sendVerificationEmail({ email, callbackURL: window.location.origin + '/' });
    if (error) return { ok: false, message: error.message || 'Could not send a new code.' };
  } catch (err) {
    return { ok: false, message: 'Could not send a new code. Check your connection and try again.' };
  }
  startResendCooldown(60);
  return { ok: true };
}

window.resendCode = async function () {
  const r = await sendNewCode(pendingEmail);
  $('otp-error').textContent = r.ok ? '' : r.message;
  if (r.ok) $('otp-info').textContent = 'We sent a new code to ' + pendingEmail + '. It can take a minute, so check your spam folder too.';
};

// the link on the first screen, for people who never entered their code
window.requestNewCode = async function () {
  const errorEl = $('auth-error');
  errorEl.style.color = '';
  const email = $('auth-email').value.trim();
  if (!email) { errorEl.textContent = 'Type your email above first.'; return; }
  const r = await sendNewCode(email);
  if (!r.ok) { errorEl.textContent = r.message; return; }
  showVerifyStep(email, 'We sent a new code to ' + email + '. Enter it below. It can take a minute, so check your spam folder too.');
};

window.submitAuth = async function () {
  const errorEl = $('auth-error');
  errorEl.textContent = '';
  errorEl.style.color = '';

  const email = $('auth-email').value.trim();
  const password = $('auth-password').value;

  if (!email || !password) {
    errorEl.textContent = 'Email and password are required.';
    return;
  }

  if (mode === 'signup') {
    const username = $('su-username').value.trim();
    const fullname = $('su-fullname').value.trim();
    const birthdate = $('su-birthdate').value;

    if (!username || !fullname || !birthdate) {
      errorEl.textContent = 'Username, your real full name and your birthdate are all required.';
      return;
    }
    if (fullname.length < 2 || !/\p{L}/u.test(fullname)) {
      errorEl.textContent = 'Please enter your real full name, as on your birth certificate.';
      return;
    }
    if (birthdate < '1900-01-01' || birthdate > todayStr()) {
      errorEl.textContent = 'Please enter your real birthdate.';
      return;
    }

    // Verified against Neon's documented signUp.email() pattern:
    // https://neon.com/docs/reference/javascript-sdk
    const { data: signUpData, error } = await auth.signUp.email({ email, password, name: fullname });

    if (error) {
      const text = error.message || 'Sign up failed.';
      errorEl.textContent = /exist|already|registered/i.test(text)
        ? text + ' If you started signing up before and never entered your code, tap "Get a new code" below.'
        : text;
      return;
    }

    // Keep the details on this phone until the email is verified. They belong to
    // this email address only, and are never used for a different account.
    localStorage.setItem('numora_pending_profile', JSON.stringify({
      username, fullname, birthdate, email: email.toLowerCase(),
    }));

    // Also keep the details on OUR server, so they follow the account to any phone
    // or browser. Nothing then depends on this page staying open until the code
    // is entered, which is the moment details used to get lost.
    try {
      await fetch('/api/pending-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          userId: signUpData && signUpData.user && signUpData.user.id,
          username,
          fullName: fullname,
          birthdate,
        }),
      });
    } catch (err) {
      console.error('Could not save the sign-up details on the server:', err);
    }

    showVerifyStep(email);
    startResendCooldown(30);
  } else {
    // Verified against Neon's documented signIn.email() pattern.
    const { error } = await auth.signIn.email({ email, password });

    if (error) {
      // With "Verify at Sign-up" on, someone who never entered their code cannot sign in.
      if (/verif/i.test((error.message || '') + ' ' + (error.code || ''))) {
        const r = await sendNewCode(email);
        showVerifyStep(email, r.ok
          ? 'Your email is not verified yet. We sent a new code to ' + email + '. Enter it below.'
          : 'Your email is not verified yet. Tap "Send a new code", then enter it below.');
        return;
      }
      errorEl.textContent = error.message || 'Sign in failed.';
      return;
    }

    window.location.href = '/numora-dashboard.html';
  }
};

window.submitOtp = async function () {
  const errorEl = $('otp-error');
  errorEl.textContent = '';
  const otp = $('otp-code').value.trim();

  if (!otp) {
    errorEl.textContent = 'Enter the code sent to your email.';
    return;
  }

  // Verified against Neon's documented emailOtp.verifyEmail() pattern:
  // https://neon.com/docs/auth/guides/email-verification
  const { data, error } = await auth.emailOtp.verifyEmail({ email: pendingEmail, otp });

  if (error) {
    errorEl.textContent = (error.message || 'That code did not work.') + ' Codes expire after 15 minutes, so tap "Send a new code" if needed.';
    return;
  }

  // Verified, but not signed in automatically: ask them to sign in. Their details
  // stay on this phone, and the dashboard offers them back on the next screen.
  if (!data || !data.session) {
    window.backToAuth();
    window.setMode('signin');
    $('auth-email').value = pendingEmail;
    $('auth-error').style.color = 'var(--text)';
    $('auth-error').textContent = 'Your email is verified. Now sign in.';
    return;
  }

  // Signed in. Try to save the profile now. If anything fails that is fine: the
  // dashboard notices a missing profile and shows the "Finish setting up" form.
  const pending = readPending();
  const mine = pending.email && pending.email === pendingEmail.toLowerCase();
  try {
    // Verified against Neon's documented authClient.token() pattern:
    // https://neon.com/docs/auth/guides/plugins/jwt
    const { data: tokenData } = await auth.token();
    if (tokenData?.token && mine && pending.username) {
      const res = await fetch('/api/create-profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenData.token}`,
        },
        body: JSON.stringify({
          username: pending.username,
          fullName: pending.fullname,
          birthdate: pending.birthdate,
        }),
      });
      if (res.ok) {
        localStorage.removeItem('numora_pending_profile');
      } else {
        console.error('create-profile failed:', await res.text());
      }
    }
  } catch (err) {
    console.error('Could not save the profile right now:', err);
  }

  window.location.href = '/numora-dashboard.html';
};
