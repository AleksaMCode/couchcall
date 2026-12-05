// Looks, some minutes after a request, whether anything was found for it.
//
// Radarr and Sonarr accept a request even when no release exists, so "Added…
// Searching for a release." cannot say whether a download will follow. By now
// a found release is either in the download queue or already imported. If it
// is neither, the chat is told that nothing was found yet. Otherwise nothing
// is said here: the events workflow reports downloads.
//
// The queue is read first and the film or the season after it. A download
// leaves the queue when it is imported, so one that is imported between the
// two reads is still seen: it shows as a file in the second read. The other
// order would miss it in both.
// Output: { found: true } or { found: false, reply }.

const noted = $('Note the request').first().json;
const isFilm = noted.app === 'Radarr';

// An empty queue arrives as one item without an id.
const queue = $(isFilm ? "Get the film's queue" : "Get the show's queue")
  .all()
  .map((item) => item.json)
  .filter((entry) => entry && entry.id);

// What "Get the film" or "Get the season" returned, read after the queue.
const media = $input.all().map((item) => item.json);

let found;
if (isFilm) {
  found = queue.some((entry) => entry.movieId === noted.movie_id) || Boolean(media[0]?.hasFile);
} else {
  const wanted = new Set(noted.episode_ids);
  found =
    queue.some((entry) => wanted.has(entry.episodeId)) ||
    media.some((episode) => episode && wanted.has(episode.id) && episode.hasFile);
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
