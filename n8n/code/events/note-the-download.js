// Notes a download the chat was just told about, so that its message can be
// updated while the download goes on.
//
// The progress workflow looks at the downloads of Radarr and Sonarr every
// minute and writes how far each is into the "Downloading" message. For that
// it has to find the message again: this note holds, under the id Radarr or
// Sonarr gave the download, the chats that were told and the number Telegram
// gave the message in each.
// Output: { key, value } to store, or nothing when there is nothing to follow.

const event = $('Event from Radarr or Sonarr').first().json.body ?? {};
const told = $('Read the event').first().json;

const id = String(event.downloadId ?? '')
  .trim()
  .toLowerCase();
if (told.kind !== 'grab' || id === '') return [];

// What Telegram answered for each message that was sent.
const messages = $input
  .all()
  .map((item) => item.json.result ?? item.json)
  .map((sent) => ({ chat_id: sent?.chat?.id, message_id: sent?.message_id }))
  .filter((message) => Number.isSafeInteger(message.chat_id) && Number.isSafeInteger(message.message_id));
if (messages.length === 0) return [];

return [
  {
    json: {
      key: `couchcall:dl:${id}`,
      value: JSON.stringify({ id, text: told.text, messages, shown: '', stalled_since: null, stalled_told: false }),
    },
  },
];
