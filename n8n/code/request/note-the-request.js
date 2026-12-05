// Notes what was just requested, for the look that follows after a wait.
//
// This workflow then checks whether anything was found for the request. For
// that it needs the ids Radarr or Sonarr gave the film or the episodes.
// Output: { app, name, movie_id } for a film, or
// { app, name, series_id, season, episode_ids } for TV.

const { app, name } = $('Lock the request').first().json;

if (app === 'Radarr') {
  return [{ json: { app, name, movie_id: $('Add the film').first().json.id } }];
}

const chosen = $('Choose the episodes').last().json;
return [
  {
    json: {
      app,
      name,
      series_id: chosen.series_id,
      season: chosen.season,
      // Output 0 is named: both outputs of that step lead here, and n8n would
      // otherwise read the error output, which is empty.
      episode_ids: $('Check the episodes again').first(0).json.episode_ids,
    },
  },
];
