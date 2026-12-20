// Writes how far each followed download is, for the message in the chat.
//
// A download is followed when the events workflow noted it: the chat was told
// "Downloading ...", and the note says which message that was. The message
// keeps its text and gets a second line, such as "43%, about 12 min left".
// Changing a message does not notify anyone, so this stays quiet. One thing
// is worth a message of its own: a download that has been stalled for a while.
// Nothing is marked as shown or told here. That is done after Telegram
// answered, for each message by itself, so what failed is tried again in the
// next minute.
// Output: { type: 'edit', key, chat_id, message_id, text } for each message
// to change, { type: 'tell', key, chat_id, message_id, text } for each new
// message, and { type: 'note', key, value, changed } for each note that has
// one of those or changed by itself. Nothing when nothing is to do.

const settings = $('Settings').first().json;
const downloads = new Map(
  $('List the downloads')
    .all()
    .map((item) => [item.json.id, item.json]),
);

const stalledMinutes = Number(settings.stalled_minutes);
const now = Number(settings.now);

// "12 min", "2 h 5 min". More than a day is what a download says in its
// first moments, before it has any speed, and is not shown.
const duration = (seconds) => {
  if (!Number.isFinite(seconds) || seconds === null || seconds >= 86400) return null;
  if (seconds < 60) return 'less than a minute';
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `about ${minutes} min`;
  const rest = minutes % 60;
  return `about ${Math.floor(minutes / 60)} h${rest === 0 ? '' : ` ${rest} min`}`;
};

const line = ({ percent, seconds_left, state }) => {
  const done = percent === null ? null : `${percent}%`;
  if (state === 'importing') return 'Downloaded, importing into the library';
  if (state === 'blocked') return 'Downloaded, but the import needs your help: look at Activity > Queue';
  if (state === 'waiting') return 'Waiting to start';
  if (state === 'unavailable') return 'Waiting for the download client';
  if (state === 'failed') return 'Stopped with an error';
  if (state === 'stalled' || state === 'paused') return [done, state].filter(Boolean).join(', ');
  const left = duration(seconds_left);
  return [done, left === null ? null : `${left} left`].filter(Boolean).join(', ') || 'Starting';
};

const out = [];
for (const item of $input.all()) {
  let note;
  try {
    note = JSON.parse(item.json.note);
  } catch {
    continue;
  }
  const download = downloads.get(note?.id);
  if (!download || typeof note.text !== 'string' || !Array.isArray(note.messages)) continue;

  const key = `couchcall:dl:${note.id}`;
  const actions = [];

  const text = `${note.text}\n${line(download)}`;
  for (const { chat_id, message_id, shown } of note.messages) {
    if (shown !== text) actions.push({ type: 'edit', key, chat_id, message_id, text });
  }

  // A torrent is often stalled for a moment when it starts. It is reported
  // when it has stayed that way, and once for each chat.
  const since = note.stalled_since ?? null;
  if (download.state !== 'stalled') {
    note.stalled_since = null;
  } else if (!Number.isFinite(note.stalled_since)) {
    note.stalled_since = now;
  } else if (stalledMinutes > 0 && now - note.stalled_since >= stalledMinutes * 60000) {
    const what = note.text.replace(/^Downloading /, '');
    for (const { chat_id, message_id, stalled_told } of note.messages) {
      if (stalled_told || note.stalled_told === true) continue;
      const told = `Download stalled for ${stalledMinutes} minutes: ${what}`;
      actions.push({ type: 'tell', key, chat_id, message_id, text: told });
    }
  }

  const changed = note.stalled_since !== since;
  if (actions.length === 0 && !changed) continue;
  out.push(...actions, { type: 'note', key, value: JSON.stringify(note), changed });
}

return out.map((json) => ({ json }));
