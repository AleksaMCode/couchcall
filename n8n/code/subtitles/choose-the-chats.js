// Decides which chats get a message about a translation.
//
// The request workflow notes, for each film, season or episode, the chats
// that asked for it. Those chats are told, each once. A title nobody asked
// the bot for, and a failure before the title is known, go to the first
// usable chat on the allowlist. With no chat at all, nothing is sent.
//
// What the MCP server asked for is noted as "mcp", which is no chat. When
// only it asked, no chat is told.
//
// The message is the text of the step before. The first message of a run
// comes straight from the lookup of who asked, which carries no text: that
// one is the text written when the translation was decided.
//
// After a translation on command no chat is written to from here. The message
// goes back to the workflow of the command, with the state that comes with it.
// Output: one { chat_id, text } for each chat, or nothing. On command, one
// { state, text }.

const settings = $('Settings').first().json;
const text = $input.first().json.text ?? $('Decide what to do').first().json.text;

if ($('Read the message').isExecuted && $('Read the message').first().json.on_command) {
  return [{ json: { state: $input.first().json.state ?? null, text } }];
}

const number = (value) => (Number.isSafeInteger(Number(value)) && Number(value) !== 0 ? Number(value) : null);

// What "Who asked?" read from Valkey: for each key the chats noted under it,
// or nothing. A failed read stops the workflow there, so a message for one
// chat never goes to another just because the note could not be read.
const who = $('Who asked?').isExecuted
  ? $('Who asked?')
      .all()
      .flatMap((item) => (Array.isArray(item.json.who) ? item.json.who : []))
  : [];
const asked = [...new Set(who.map(number).filter((chat) => chat !== null))];
const mcp = who.some((value) => String(value) === 'mcp');

// The first entry of the allowlist that is a chat id. An entry that is not
// one is passed over, so a mistake in the list does not silence the rest.
const first = String(settings.allowed_chat_ids ?? '')
  .split(',')
  .map((id) => number(id.trim()))
  .find((chat) => chat !== null);

const chats = asked.length > 0 ? asked : mcp || first === undefined ? [] : [first];
return chats.map((chat_id) => ({ json: { chat_id, text } }));
