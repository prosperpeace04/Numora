// Verified against OneSignal's official API reference:
// https://documentation.onesignal.com/reference/create-notification
// Launch link: the `url` setting, which should start with https:// and opens
// when a person taps the notification
// (https://documentation.onesignal.com/docs/en/links).

const CHUNK_SIZE = 2000; // well inside OneSignal's per-request limit

/**
 * Sends a push notification to people by their external_id (which the
 * dashboard sets to our own users.id through OneSignal.login()).
 * Returns one OneSignal response per batch.
 *
 * Note from OneSignal's docs: a request can succeed (HTTP 200) and still send
 * to nobody. In that case the response has no `id` and an `errors` entry, so
 * callers should check `id`, not just that the call did not throw.
 *
 * @param {string[]} userIds
 * @param {string} message
 * @param {{ url?: string, title?: string }} [options]
 */
export async function sendPushToUsers(userIds, message, { url, title = 'Numora' } = {}) {
  const appId = process.env.ONESIGNAL_APP_ID;
  const apiKey = process.env.ONESIGNAL_API_KEY;
  if (!appId || !apiKey) {
    throw new Error('OneSignal is not set up: ONESIGNAL_APP_ID or ONESIGNAL_API_KEY is missing in Vercel.');
  }

  const results = [];
  for (let i = 0; i < userIds.length; i += CHUNK_SIZE) {
    const body = {
      app_id: appId,
      target_channel: 'push',
      include_aliases: { external_id: userIds.slice(i, i + CHUNK_SIZE) },
      contents: { en: message },
      headings: { en: title },
    };
    if (url) body.url = url;

    const res = await fetch('https://api.onesignal.com/notifications', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Key ${apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`OneSignal send failed (${res.status}): ${text}`);
    }
    results.push(await res.json());
  }
  return results;
}
