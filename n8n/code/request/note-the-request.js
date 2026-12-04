// Notes what was just requested, for the two things that happen later.
//
// 1. The events workflow tells the chat when Radarr or Sonarr downloads
//    something. It finds the chat under who_key, which is built from the same
//    catalogue id that Radarr and Sonarr send with their events.
// 2. After a wait, this workflow looks whether anything was found for the
//    request. For that it needs the ids Radarr or Sonarr gave the film or the
//    episodes.
// Output: { app, name, who_key, who_value, movie_id } for a film, or
// { app, name, who_key, who_value, series_id, season, episode_ids } for TV.

const settings = $('Settings').first().json;
const { app, name } = $('Lock the request').first().json;
const who_value = JSON.stringify({ chat_id: settings.chat_id, name });

if (app === 'Radarr') {
  const film = $('Pick the match').first().json.movie;
  return [
    {
      json: {
        app,
        name,
        who_key: `couchcall:who:movie:${film.tmdbId}`,
        who_value,
        movie_id: $('Add the film').first().json.id,
      },
    },
  ];
}

const show = $('Pick the show').first().json.show;
const chosen = $('Choose the episodes').last().json;
return [
  {
    json: {
      app,
      name,
      who_key: `couchcall:who:tv:${show.tvdbId}`,
      who_value,
      series_id: chosen.series_id,
      season: chosen.season,
      // Output 0 is named: both outputs of that step lead here, and n8n would
      // otherwise read the error output, which is empty.
      episode_ids: $('Check the episodes again').first(0).json.episode_ids,
    },
  },
];
