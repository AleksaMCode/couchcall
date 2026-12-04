// Decides which chat gets the message about an event.
//
// The request workflow notes, for each film or show, the chat that asked for
// it. That chat is told. Radarr and Sonarr also download things nobody asked
// the bot for, such as a new episode of a monitored season after the note has
// expired, and the connection test belongs to no request either. Those go to
// the first chat on the allowlist. With no chat at all, nothing is sent.
//
// This step runs only after "Who asked?" has read Valkey. A failed read stops
// the workflow there, so a message for one chat never goes to another just
// because the note could not be read.
// Output: { send: true, chat_id, text } or { send: false }.

const settings = $('Settings').first().json;
const event = $('Read the event').first().json;

// What "Who asked?" read from Valkey: the note as text, or nothing.
const stored = $input.first().json.who;
let who = null;
if (typeof stored === 'string' && stored !== '') {
  try {
    who = JSON.parse(stored);
  } catch {
    who = null;
  }
}

const number = (value) => (Number.isSafeInteger(Number(value)) && Number(value) !== 0 ? Number(value) : null);
const first = String(settings.allowed_chat_ids ?? '')
  .split(',')
  .map((id) => id.trim())
  .find((id) => id !== '');

const chat_id = number(who?.chat_id) ?? number(first);
if (chat_id === null) return [{ json: { send: false } }];

return [{ json: { send: true, chat_id, text: event.text } }];
