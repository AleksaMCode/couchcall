// Lets the run go on only for a film or episode that was asked for in the chat.
//
// Bazarr reports every subtitle it saves, also for films and shows that were
// in the library before, were added in Radarr or Sonarr by hand, or were
// searched for in Bazarr itself. The request workflow notes the chats that
// asked for a film, season or episode, and keeps the note for 30 days. With
// no note there was no request, and nothing is translated and nothing said.
// The setting turns this off, so that every subtitle is considered.
// Output: what "Who asked?" read, or nothing to end the run here.

const settings = $('Settings').first().json;
const notes = $input.all();

const off = ['false', '0', 'no', 'off'].includes(
  String(settings.only_requested ?? '')
    .trim()
    .toLowerCase(),
);
const requested = notes.some((item) => Array.isArray(item.json.who) && item.json.who.length > 0);

return off || requested ? notes : [];
