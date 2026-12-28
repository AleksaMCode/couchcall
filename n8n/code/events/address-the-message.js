// Decides which chats get the message about an event.
//
// The request workflow notes, for each film, season or episode, the chats
// that asked for it. Those chats are told, each once, also when the event
// covers several notes, such as a season pack that one chat asked for as a
// season and another for one of its episodes. Radarr and Sonarr also download
// things nobody asked the bot for, such as something added in their own web
// UI, and the connection test belongs to no request either. Those go to the
// first usable chat on the allowlist. With no chat at all, nothing is sent.
//
// What the MCP server asked for is noted as "mcp", which is no chat. When
// only it asked, no chat is told: its client asks for the downloads when it
// wants to know. A chat that asked for the same thing is still told.
//
// This step runs only after "Who asked?" has read Valkey. A failed read stops
// the workflow there, so a message for one chat never goes to another just
// because the note could not be read.
// Output: one { send: true, chat_id, text } for each chat, or { send: false }.

const settings = $('Settings').first().json;
const event = $('Read the event').first().json;

const number = (value) => (Number.isSafeInteger(Number(value)) && Number(value) !== 0 ? Number(value) : null);

// What "Who asked?" read from Valkey: for each key what was noted under it,
// or nothing.
const who = $input.all().flatMap((item) => (Array.isArray(item.json.who) ? item.json.who : []));
const asked = [...new Set(who.map(number).filter((chat) => chat !== null))];
const mcp = who.some((value) => String(value) === 'mcp');

// The first entry of the allowlist that is a chat id. An entry that is not
// one is passed over, so a mistake in the list does not silence the rest.
const first = String(settings.allowed_chat_ids ?? '')
  .split(',')
  .map((id) => number(id.trim()))
  .find((chat) => chat !== null);

const chats = asked.length > 0 ? asked : mcp || first === undefined ? [] : [first];
if (chats.length === 0) return [{ json: { send: false } }];

return chats.map((chat_id) => ({ json: { send: true, chat_id, text: event.text } }));
