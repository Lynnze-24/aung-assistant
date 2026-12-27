/*
 * The link to Aung's Google Calendar. It runs as a Google Apps Script web app inside Aung's own Google account, so
 * no Google password or token is ever stored anywhere else. The assistant in AWS calls it to see when Aung is busy
 * and to book a meeting. How to install it: README.md, "Meetings".
 */

/** SHA-256 of the key the assistant sends, in hex. The key itself is only in AWS. Filled in when installing. */
const KEY_HASH = '';

const MINUTES = 30;

function doPost(e) {
  try {
    const ask = JSON.parse(e.postData.contents);
    if (!KEY_HASH || sha256(String(ask.key)) !== KEY_HASH) return answer({ error: 'not_allowed' });
    if (ask.action === 'busy') return answer({ busy: busy(ask.from, ask.to) });
    if (ask.action === 'book') return answer(book(ask));
    return answer({ error: 'bad_request' });
  } catch (err) {
    console.error(err);
    return answer({ error: 'failed' });
  }
}

/** Only the times of appointments leave the calendar, never what they are about. */
function busy(from, to) {
  const { calendars } = Calendar.Freebusy.query({ timeMin: from, timeMax: to, items: [{ id: 'primary' }] });
  if (calendars.primary.errors) throw new Error(JSON.stringify(calendars.primary.errors));
  return calendars.primary.busy || [];
}

function book({ id, start, when, name, email, topic, from, most }) {
  // one booking at a time, so two visitors can't get the same slot
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    // asked again after a lost answer: the meeting is already there
    let known = find(id);
    // Google never gives an id out twice, not even after the meeting was deleted
    while (known && known.status === 'cancelled') known = find((id += '0'));
    if (known) return { meet: known.hangoutLink || '' };

    const end = new Date(new Date(start).getTime() + MINUTES * 60000).toISOString();
    if (busy(start, end).length) return { error: 'taken' };
    if (most && upcoming(email) >= most) return { error: 'most' };

    // Google titles the invitation in this calendar's time zone, so `when` tells the visitor their own time
    const event = Calendar.Events.insert(
      {
        id,
        summary: `${name} and Aung Htet Lin`,
        description: `${topic}\n\n${when}\n\nBooked with the AI assistant on ${from}. To change or cancel, reply to this invitation.`,
        start: { dateTime: start },
        end: { dateTime: end },
        attendees: [{ email, displayName: name }],
        guestsCanInviteOthers: false,
        // only the assistant's own bookings are counted, not other meetings with the same person
        extendedProperties: { private: { bookedBy: email } },
        conferenceData: { createRequest: { requestId: id, conferenceSolutionKey: { type: 'hangoutsMeet' } } },
      },
      'primary',
      { conferenceDataVersion: 1, sendUpdates: 'all' },
    );
    return { meet: event.hangoutLink || '' };
  } finally {
    lock.releaseLock();
  }
}

/** How many meetings this email address has booked that are not over yet. Deleted ones don't count. */
function upcoming(email) {
  return Calendar.Events.list('primary', { privateExtendedProperty: `bookedBy=${email}`, timeMin: new Date().toISOString(), singleEvents: true }).items.length;
}

function find(id) {
  try {
    return Calendar.Events.get('primary', id);
  } catch (err) {
    return null;
  }
}

function sha256(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map((byte) => (byte & 255).toString(16).padStart(2, '0'))
    .join('');
}

function answer(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

/** Run this once by hand: Google asks for the calendar permission, and the log shows that it works. */
function test() {
  const now = new Date();
  const week = new Date(now.getTime() + 7 * 86400000);
  console.log(`The calendar can be read: ${busy(now.toISOString(), week.toISOString()).length} busy times in the next 7 days.`);
}
