// Works out how the show gets into Sonarr.
//
// A show Sonarr already has keeps the quality profile it was added with: a
// profile belongs to the whole show, not to one season. A new show gets the
// profile for the requested resolution, and is added without downloading
// anything; the season or episode is chosen in a later step.
//
// Subtitles are turned off for the whole show, as a tag on it: Bazarr is set
// up to take the language profile away from a show with that tag. A request
// without subtitles puts the tag on the show, and one that explicitly asks
// for subtitles takes it off again and puts the tag for subtitles on. A
// request that says nothing leaves the show as it is. A new show is added
// with its tags; for a show Sonarr has, "Choose the episodes"
// works out the change from its current tags, and the change is made just
// before the episodes are searched for. The two tags were asked for just
// before: Sonarr creates a tag that does not exist yet, and returns the one
// that does. Sonarr deletes tags that nothing uses, so they cannot simply be
// created once by hand.
//
// A new show is refused here when the drive has less free space than the
// settings ask for, before it is added. For a show Sonarr has, the refusal is
// only passed on as no_space: "Choose the episodes" uses it once it knows that
// something is left to download, so that a season that is already in the
// library is still reported as such.
// Output: { ok: true, series_id, label, note, off_tag, tags_add, tags_remove,
// no_space, body } or { ok: false, reply }. series_id is 0 and body is set when
// the show still has to be added. note is added to the reply that the request
// was added, or empty; off_tag, tags_add and tags_remove are ids of Sonarr's
// tags.

const settings = $('Settings').first().json;
const request = $('Check request').first().json.request;
const { show, name } = $('Pick the show').first().json;

const two = (number) => String(number).padStart(2, '0');
const what = request.episode ? `S${two(request.season)}E${two(request.episode)}` : `season ${request.season}`;

const profiles = $input
  .all()
  .map((item) => item.json)
  .filter((profile) => profile && profile.id);
const wantsUhd = request.resolution === '2160p';
const profileName = wantsUhd ? settings.profile_4k : settings.profile_default;

const fail = (reply) => [{ json: { ok: false, reply } }];

// The reason to refuse the request for lack of free space, or an empty text.
// Sonarr reports the free space of the drive that holds each of its root
// folders, in bytes. A new show goes into the root folder from the settings. A
// show Sonarr has stays where it is, which can be another root folder on
// another drive, so the one that holds its path counts. A limit of 0 turns the
// check off. Space that downloads still in progress will take is not counted.
const spaceProblem = (title) => {
  const limit = settings.min_free_gb_show;
  if (!(limit > 0)) return '';
  const clean = (path) => String(path ?? '').replace(/\/+$/, '');
  const folders = $("Get Sonarr's root folders")
    .all()
    .map((item) => item.json)
    .filter((candidate) => candidate && candidate.path);
  // One root folder can lie inside another: the longest match is the closest.
  const folder = show.id
    ? folders
        .filter((candidate) => `${clean(show.path)}/`.startsWith(`${clean(candidate.path)}/`))
        .sort((a, b) => clean(b.path).length - clean(a.path).length)[0]
    : folders.find((candidate) => clean(candidate.path) === clean(settings.tv_root));
  if (!folder && show.id) {
    return `Sonarr has no root folder for ${name}, which is in "${show.path}". Add the folder that holds it in Sonarr.`;
  }
  if (!folder) {
    return `Sonarr has no root folder "${settings.tv_root}". Add it in Sonarr, or correct TV_ROOT in the settings.`;
  }
  if (!Number.isFinite(folder.freeSpace)) {
    return `Sonarr could not tell how much space is free in "${folder.path}". Check that the drive is mounted, then try again.`;
  }
  const free = folder.freeSpace / 1024 ** 3;
  if (free >= limit) return '';
  // Rounded down, so that the number shown is never as high as the limit.
  const shown = (Math.floor(free * 10) / 10).toFixed(1);
  return `Not enough free space for ${title}: ${shown} GB free, and a show needs at least ${limit} GB.`;
};

const tagId = (node) => {
  const id = $(node).first().json?.id;
  return Number.isInteger(id) ? id : null;
};
const offTag = tagId("Get Sonarr's no-subtitles tag");
const onTag = tagId("Get Sonarr's subtitles tag");
if (offTag === null || onTag === null) return fail('Sonarr did not return the tags for subtitles. Try again.');

const current = show.id ? (show.tags ?? []) : [];
const isOff = current.includes(offTag);

let tags_add = [];
let tags_remove = [];
let note = '';
// A choice the message states always names both tags, whatever the show had
// when it was looked up: another request may change its tags before "Get the
// show" reads them again. "Choose the episodes" compares the two lists with
// those fresh tags and sends only what differs, so a show that already has
// the choice gets no update.
if (request.subtitles === false) {
  // The tag for subtitles would give the show its profile back.
  tags_add = [offTag];
  tags_remove = [onTag];
  note = ', without subtitles for the whole show';
} else if (request.subtitles === true) {
  // Taking the tag off alone leaves the show without a profile in Bazarr.
  // The tag for subtitles is matched to the profile there and brings it back.
  tags_remove = [offTag];
  tags_add = [onTag];
  if (isOff) note = ', with subtitles again for the whole show';
} else if (isOff) {
  note = ', without subtitles, as set for the show before';
}
// A declined translation is named after the subtitles, but only when the show
// will have subtitles: without them there is nothing to translate, and the
// reply already says so.
const subtitlesOff = request.subtitles === false || (request.subtitles === null && isOff);
if (request.translate === false && !subtitlesOff) note += ', without AI translation';

const noSpace = spaceProblem(`${name} ${what}`);

if (show.id) {
  const currentProfile = profiles.find((profile) => profile.id === show.qualityProfileId);
  const kept =
    currentProfile && currentProfile.name !== profileName
      ? `, with the show's existing profile "${currentProfile.name}"`
      : '';
  return [
    {
      json: {
        ok: true,
        series_id: show.id,
        label: `${name} ${what}${kept}`,
        note,
        off_tag: offTag,
        tags_add,
        tags_remove,
        no_space: noSpace,
        body: null,
      },
    },
  ];
}

const profile = profiles.find((candidate) => candidate.name === profileName);
if (!profile) {
  return fail(
    `Sonarr has no quality profile named "${profileName}". Create it in Sonarr, or correct the profile name in the settings.`,
  );
}

if (noSpace) return fail(noSpace);

return [
  {
    json: {
      ok: true,
      series_id: 0,
      label: `${name} ${what}${wantsUhd ? ', up to 4K' : ''}`,
      note,
      off_tag: offTag,
      tags_add,
      tags_remove,
      no_space: '',
      body: {
        ...show,
        tags: [...new Set([...(show.tags ?? []), ...tags_add])],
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
