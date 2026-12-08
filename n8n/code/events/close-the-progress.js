// Ends the progress shown in a "Downloading" message once the file is imported.
//
// The progress workflow can only update a message while the download is in
// the queue of Radarr or Sonarr. After the import it is gone from there, and
// the message would keep its last state, such as "97%". So the message is
// changed one last time, to say that the download is done.
// Output: one { chat_id, message_id, text } for each message, or nothing when
// the download was not followed.

let note;
try {
  note = JSON.parse($input.first().json.note);
} catch {
  note = null;
}
if (!note || typeof note.text !== 'string' || !Array.isArray(note.messages)) return [];

const text = note.text.replace(/^Downloading /, 'Downloaded ');
return note.messages.map(({ chat_id, message_id }) => ({ json: { chat_id, message_id, text } }));
