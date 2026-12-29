// Lets the run go on only for a film or episode that was asked for in the chat.
//
// Bazarr reports every subtitle it saves, also for films and shows that were
// in the library before, were added in Radarr or Sonarr by hand, or were
// searched for in Bazarr itself. The request workflow notes the chats that
// asked for a film, season or episode, and keeps the note for 30 days.
//
// A translation has to be asked for. "Translation allowed?" read what the
// request noted for each key: "asked" when it asked for the translation,
// "off" when it declined it, otherwise "default" or nothing. For an episode
// the keys are its season's and its own, in that order, and the "asked" or
// "off" that was noted last in that order decides: a request for the episode
// itself says more than one for its whole season. "asked" lets the run go
// on, and "off" ends it here whatever the setting, and nothing is said.
// With neither, nothing is translated, unless the setting says that every
// subtitle is to be considered.
// "on" is what older versions noted for a request that said nothing, so it
// counts as "default".
// A translation on command is itself the request, and always goes on.
// Output: what "Who asked?" read, or nothing to end the run here.

const settings = $('Settings').first().json;
const notes = $('Who asked?').all();
if ($('Read the message').first().json.on_command) return notes;
const choices = $input
  .all()
  .map((item) => item.json.translate)
  .filter((choice) => choice === 'asked' || choice === 'off');
if (choices.length > 0) return choices[choices.length - 1] === 'asked' ? notes : [];

const every = ['false', '0', 'no', 'off'].includes(
  String(settings.only_requested ?? '')
    .trim()
    .toLowerCase(),
);

return every ? notes : [];
