// Decides what becomes of the note of a download after its messages were
// marked as downloaded.
//
// Changing a message can fail for one chat and work for another. The note is
// the only place that knows which messages belong to the download, so it is
// removed only when every message was changed. Otherwise it is kept with the
// messages that are still open: a later import of the same download, such as
// the next episode of a season pack, tries those again.
// Output: { forget: true }, or { forget: false, key, value } to keep.

const note = JSON.parse($('Get the note of the download').first().json.note);

// What Telegram answered for each message it changed. A failed change has no
// such answer.
const changed = new Set(
  $input
    .all()
    .map((item) => item.json.result ?? item.json)
    .filter((sent) => Number.isSafeInteger(sent?.chat?.id) && Number.isSafeInteger(sent?.message_id))
    .map((sent) => `${sent.chat.id}:${sent.message_id}`),
);

const open = note.messages.filter((message) => !changed.has(`${message.chat_id}:${message.message_id}`));
if (open.length === 0) return [{ json: { forget: true } }];

return [
  {
    json: {
      forget: false,
      key: `couchcall:dl:${note.id}`,
      value: JSON.stringify({ ...note, messages: open }),
    },
  },
];
