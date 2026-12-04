// Finds the quality profile by name and builds what is sent to Radarr.
// The body is the lookup result itself, which already holds everything that
// identifies the film, with the fields that say where and how to add it.
// Output: { ok: true, app, name, lock_key, body } or { ok: false, reply }.

const settings = $('Settings').first().json;
const request = $('Check request').first().json.request;
const { movie, name } = $('Pick the match').first().json;

const wantsUhd = request.resolution === '2160p';
const profileName = wantsUhd ? settings.profile_4k : settings.profile_default;
const profile = $input
  .all()
  .map((item) => item.json)
  .find((candidate) => candidate && candidate.name === profileName);

if (!profile) {
  return [
    {
      json: {
        ok: false,
        reply: `Radarr has no quality profile named "${profileName}". Create it in Radarr, or correct the profile name in the settings.`,
      },
    },
  ];
}

return [
  {
    json: {
      ok: true,
      app: 'Radarr',
      name: wantsUhd ? `${name}, up to 4K` : name,
      lock_key: `couchcall:req:movie:${movie.tmdbId}`,
      body: {
        ...movie,
        rootFolderPath: settings.movies_root,
        qualityProfileId: profile.id,
        monitored: true,
        minimumAvailability: 'released',
        addOptions: { searchForMovie: true },
      },
    },
  },
];
