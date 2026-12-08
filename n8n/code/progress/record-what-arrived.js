// Records in the note of each download what reached the chat.
//
// Telegram can fail for one message and work for another. A message counts
// as changed, and a chat as told, only when Telegram answered with that
// message. What failed stays open in the note, and the next run, a minute
// later, tries it again. This step runs after both Telegram steps, because
// it is the lowest of the three that follow "Write the updates".
// Output: { key, value } for each note to store, or nothing.

const items = $input.all().map((item) => item.json);

const answers = (name) => ($(name).isExecuted ? $(name).all() : []).map((item) => item.json);
const sameChat = (sent, action) => sent?.chat?.id !== undefined && String(sent.chat.id) === String(action.chat_id);

// The answers are in the order of the actions. An answer is also compared
// with the action, so a failure, which has no message in it, never counts.
const arrived = (type, name, same) => {
  const actions = items.filter((item) => item.type === type);
  const got = answers(name);
  if (got.length !== actions.length) return [];
  return actions.filter((action, index) => same(got[index], got[index]?.result ?? got[index], action));
};

const edited = arrived(
  'edit',
  'Update the message',
  (answer, sent, action) =>
    (sameChat(sent, action) && Number(sent.message_id) === Number(action.message_id)) ||
    // Telegram refuses a change to the text a message already has.
    /message is not modified/i.test(JSON.stringify(answer ?? '')),
);
const told = arrived('tell', 'Send message', (answer, sent, action) => sameChat(sent, action));

const of = (action) => `${action.key}:${action.chat_id}:${action.message_id}`;
const shown = new Map(edited.map((action) => [of(action), action.text]));
const reported = new Set(told.map(of));

const out = [];
for (const { key, value, changed } of items.filter((item) => item.type === 'note')) {
  const note = JSON.parse(value);
  let marked = false;
  for (const message of note.messages) {
    const id = of({ key, ...message });
    if (shown.has(id)) {
      message.shown = shown.get(id);
      marked = true;
    }
    if (reported.has(id)) {
      message.stalled_told = true;
      marked = true;
    }
  }
  if (marked || changed) out.push({ key, value: JSON.stringify(note) });
}

return out.map((json) => ({ json }));
