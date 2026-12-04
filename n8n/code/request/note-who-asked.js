// Notes which chat asked, before Radarr or Sonarr are told to fetch anything.
//
// The events workflow tells the chat when Radarr or Sonarr downloads
// something. It finds the chat under who_key, which is built from the same
// catalogue id that Radarr and Sonarr send with their events. The note is
// written before the film is added or the search is started, so no download
// can be reported before the note exists.
// Output: { who_key, who_value }.

const settings = $('Settings').first().json;
const { app, name } = $('Lock the request').first().json;

const who_key =
  app === 'Radarr'
    ? `couchcall:who:movie:${$('Pick the match').first().json.movie.tmdbId}`
    : `couchcall:who:tv:${$('Pick the show').first().json.show.tvdbId}`;

return [{ json: { who_key, who_value: JSON.stringify({ chat_id: settings.chat_id, name }) } }];
