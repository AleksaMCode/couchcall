// Finds the quality profile by name and builds what is sent to Radarr.
// The body is the lookup result itself, which already holds everything that
// identifies the film, with the fields that say where and how to add it.
//
// A request without subtitles adds the film with the tag named in the
// settings. Bazarr is set up to take the language profile away from a film
// with that tag, so it never searches for a subtitle for it. The tag is on
// the film from the moment Radarr has it, before any file can arrive. The
// film is always new to Radarr here: one it already has is refused earlier.
// "Get Radarr's no-subtitles tag" asked Radarr to create the tag, which
// returns the tag as it is when it exists already. Radarr deletes tags that
// nothing uses, so the tag cannot simply be created once by hand.
//
// The film is refused when the drive has less free space than the settings ask
// for. Nothing has been added to Radarr at this point.
// Output: { ok: true, app, name, note, lock_key, body } or { ok: false, reply }.
// note is added to the reply that the film was added, or empty.

const settings = $('Settings').first().json;
const request = $('Check request').first().json.request;
const { movie, name } = $('Pick the match').first().json;

const fail = (reply) => [{ json: { ok: false, reply } }];

// The reason to refuse the request for lack of free space, or an empty text.
// Radarr reports the free space of the drive that holds each of its root
// folders, in bytes. A limit of 0 turns the check off. Space that downloads
// still in progress will take is not counted.
const spaceProblem = (title) => {
  const limit = settings.min_free_gb_film;
  if (!(limit > 0)) return '';
  const clean = (path) => String(path ?? '').replace(/\/+$/, '');
  const folder = $("Get Radarr's root folders")
    .all()
    .map((item) => item.json)
    .find((candidate) => candidate && candidate.path && clean(candidate.path) === clean(settings.movies_root));
  if (!folder) {
    return `Radarr has no root folder "${settings.movies_root}". Add it in Radarr, or correct MOVIES_ROOT in the settings.`;
  }
  if (!Number.isFinite(folder.freeSpace)) {
    return `Radarr could not tell how much space is free in "${folder.path}". Check that the drive is mounted, then try again.`;
  }
  const free = folder.freeSpace / 1024 ** 3;
  if (free >= limit) return '';
  // Rounded down, so that the number shown is never as high as the limit.
  const shown = (Math.floor(free * 10) / 10).toFixed(1);
  return `Not enough free space for ${title}: ${shown} GB free, and a film needs at least ${limit} GB.`;
};

const wantsUhd = request.resolution === '2160p';
const profileName = wantsUhd ? settings.profile_4k : settings.profile_default;
const profile = $input
  .all()
  .map((item) => item.json)
  .find((candidate) => candidate && candidate.name === profileName);

if (!profile) {
  return fail(
    `Radarr has no quality profile named "${profileName}". Create it in Radarr, or correct the profile name in the settings.`,
  );
}

const noSpace = spaceProblem(name);
if (noSpace) return fail(noSpace);

let tags = movie.tags ?? [];
let note = '';
if (request.translate === true) note = ', with AI translation';
if (request.translate === false) note = ', without AI translation';
if (request.subtitles === false) {
  const tag = $("Get Radarr's no-subtitles tag").first().json;
  if (!Number.isInteger(tag?.id)) return fail('Radarr did not return the tag that turns subtitles off. Try again.');
  tags = [...new Set([...tags, tag.id])];
  note = ', without subtitles';
}

return [
  {
    json: {
      ok: true,
      app: 'Radarr',
      name: wantsUhd ? `${name}, up to 4K` : name,
      note,
      lock_key: `couchcall:req:movie:${movie.tmdbId}`,
      body: {
        ...movie,
        rootFolderPath: settings.movies_root,
        qualityProfileId: profile.id,
        monitored: true,
        minimumAvailability: 'released',
        tags,
        addOptions: { searchForMovie: true },
      },
    },
  },
];
