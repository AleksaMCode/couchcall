// Works out how the show gets into Sonarr.
//
// A show Sonarr already has keeps the quality profile it was added with: a
// profile belongs to the whole show, not to one season. A new show gets the
// profile for the requested resolution, and is added without downloading
// anything; the season or episode is chosen in a later step.
// Output: { ok: true, series_id, label, body } or { ok: false, reply }.
// series_id is 0 and body is set when the show still has to be added.

const settings = $('Settings').first().json;
const request = $('Check request').first().json.request;
const { show, name } = $('Pick the show').first().json;

const two = (number) => String(number).padStart(2, '0');
const what = request.episode
  ? `S${two(request.season)}E${two(request.episode)}`
  : `season ${request.season}`;

const profiles = $input
  .all()
  .map((item) => item.json)
  .filter((profile) => profile && profile.id);
const wantsUhd = request.resolution === '2160p';
const profileName = wantsUhd ? settings.profile_4k : settings.profile_default;

if (show.id) {
  const current = profiles.find((profile) => profile.id === show.qualityProfileId);
  const note = current && current.name !== profileName ? `, with the show's existing profile "${current.name}"` : '';
  return [{ json: { ok: true, series_id: show.id, label: `${name} ${what}${note}`, body: null } }];
}

const profile = profiles.find((candidate) => candidate.name === profileName);
if (!profile) {
  return [
    {
      json: {
        ok: false,
        reply: `Sonarr has no quality profile named "${profileName}". Create it in Sonarr, or correct the profile name in the settings.`,
      },
    },
  ];
}

return [
  {
    json: {
      ok: true,
      series_id: 0,
      label: `${name} ${what}${wantsUhd ? ', up to 4K' : ''}`,
      body: {
        ...show,
        rootFolderPath: settings.tv_root,
        qualityProfileId: profile.id,
        monitored: true,
        seasonFolder: true,
        // Seasons that come out later are not monitored by themselves; the
        // lookup result would otherwise carry Sonarr's default of "all".
        monitorNewItems: 'none',
        addOptions: { monitor: 'none', searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false },
      },
    },
  },
];
