// Looks, some minutes after a request, whether anything was found for it.
//
// Radarr and Sonarr accept a request even when no release exists, so "Added…
// Searching for a release." cannot say whether a download will follow. By now
// a found release is either in the download queue or already imported. If it
// is neither, the chat is told that nothing was found yet. Otherwise nothing
// is said here: the events workflow reports downloads.
// Output: { found: true } or { found: false, reply }.

const noted = $('Note the request').first().json;

// The queue as "Get the film's queue" or "Get the show's queue" returned it.
// An empty queue arrives as one item without an id.
const queue = $input
  .all()
  .map((item) => item.json)
  .filter((entry) => entry && entry.id);

let found;
if (noted.app === 'Radarr') {
  const film = $('Get the film').first().json;
  found = Boolean(film.hasFile) || queue.some((entry) => entry.movieId === noted.movie_id);
} else {
  const wanted = new Set(noted.episode_ids);
  const imported = $('Get the season')
    .all()
    .map((item) => item.json)
    .some((episode) => episode && wanted.has(episode.id) && episode.hasFile);
  found = imported || queue.some((entry) => wanted.has(entry.episodeId));
}

if (found) return [{ json: { found: true } }];
return [
  {
    json: {
      found: false,
      reply: `Nothing found yet for ${noted.name}. ${noted.app} keeps looking, and I'll tell you when a download starts.`,
    },
  },
];
