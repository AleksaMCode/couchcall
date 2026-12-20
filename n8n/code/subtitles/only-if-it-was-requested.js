// Lets the run go on only for a film or episode that was asked for in the chat.
//
// Bazarr reports every subtitle it saves, also for films and shows that were
// in the library before, were added in Radarr or Sonarr by hand, or were
// searched for in Bazarr itself. The request workflow notes the chats that
// asked for a film, season or episode, and keeps the note for 30 days. With
// no note there was no request, and nothing is translated and nothing said.
// The setting turns this off, so that every subtitle is considered.
//
// A request can also decline the translation. "Translation allowed?" read
// what the request noted for each key: "off", "on", or nothing. For an
// episode the keys are its season's and its own, in that order, and the one
// that was noted last in that order decides: a request for the episode
// itself says more than one for its whole season. "off" ends the run here
// whatever the setting, and nothing is said.
// A translation on command is itself the request, and always goes on.
// Output: what "Who asked?" read, or nothing to end the run here.

const settings = $('Settings').first().json;
const notes = $('Who asked?').all();
if ($('Read the message').first().json.on_command) return notes;
const choices = $input
  .all()
  .map((item) => item.json.translate)
  .filter((choice) => choice === 'on' || choice === 'off');
if (choices.length > 0 && choices[choices.length - 1] === 'off') return [];

const off = ['false', '0', 'no', 'off'].includes(
  String(settings.only_requested ?? '')
    .trim()
    .toLowerCase(),
);
const requested = notes.some((item) => Array.isArray(item.json.who) && item.json.who.length > 0);

return off || requested ? notes : [];
