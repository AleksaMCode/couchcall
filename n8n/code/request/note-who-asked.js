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
// Output: { who_key, who_value }. who_value is the chat to add to the set.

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

return [{ json: { who_key, who_value: String(settings.chat_id) } }];
