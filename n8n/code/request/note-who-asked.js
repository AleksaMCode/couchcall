// Notes which chat asked, before Radarr or Sonarr are told to fetch anything.
//
// The events workflow tells the chat when Radarr or Sonarr downloads
// something. It finds the chat under who_key, which is built from the same
// catalogue id that Radarr and Sonarr send with their events. The note is
// written before the film is added or the search is started, so no download
// can be reported before the note exists.
//
// A TV note is kept for what was asked for, not for the whole show: one key
// for a season, one for a single episode. Two chats that ask for different
// seasons of a show are then each told about their own. The key holds a set
// of chats, so a second chat that asks for the same thing is added to it.
//
// Next to it, under the same name with "translate" in place of "who", goes
// whether a missing subtitle may be translated by AI: "asked" when the request
// asked for it, "off" when it declined it, and "default" when it said
// nothing, which leaves it to the setting. The latest request for the film,
// season or episode decides, whichever chat sent it.
//
// A request of the MCP server comes from no chat. "mcp" is noted in place of
// one: the events workflow then knows that the download was asked for, and
// tells no chat about it that did not ask for it itself.
// Output: { who_key, who_value, translate_key, translate_value }. who_value is
// the chat to add to the set, or "mcp".

const settings = $('Settings').first().json;
const { app } = $('Lock the request').first().json;

let who_key;
if (app === 'Radarr') {
  who_key = `couchcall:who:movie:${$('Pick the match').first().json.movie.tmdbId}`;
} else {
  const request = $('Check request').first().json.request;
  const show = `couchcall:who:tv:${$('Pick the show').first().json.show.tvdbId}`;
  who_key = request.episode ? `${show}:s${request.season}:e${request.episode}` : `${show}:s${request.season}`;
}

const translate_key = who_key.replace(/^couchcall:who:/, 'couchcall:translate:');
const { translate } = $('Check request').first().json.request;
const translate_value = translate === true ? 'asked' : translate === false ? 'off' : 'default';

const who_value = settings.source === 'mcp' ? 'mcp' : String(settings.chat_id);

return [{ json: { who_key, who_value, translate_key, translate_value } }];
