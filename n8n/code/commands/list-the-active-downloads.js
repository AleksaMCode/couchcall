// Lists what is being downloaded, for /films status and /tv status.
//
// The input is the queue of Radarr or of Sonarr, one item for each page. A
// season pack is in Sonarr's queue once per episode, each time with the
// numbers of the whole download, so its records are put together into one line.
// How a record is read is the same as in "List the downloads" of the progress
// workflow. Code nodes cannot share code, so a change to one belongs in both.
// Output: { title, empty, lines }: the heading, what to say when there is
// nothing to list, and one line for each download.

const isTv = $('Settings').first().json.command === 'tv';

const lower = (value) => String(value ?? '').toLowerCase();

// "00:12:30", or "1.02:00:00" with days in front.
const seconds = (timeleft) => {
  const match = /^(?:(\d+)\.)?(\d{1,2}):(\d{2}):(\d{2})/.exec(String(timeleft ?? ''));
  if (!match) return null;
  const [days, hours, minutes, secs] = match.slice(1).map((part) => Number(part ?? 0));
  return ((days * 24 + hours) * 60 + minutes) * 60 + secs;
};

const stateOf = (record) => {
  const status = lower(record.status);
  const tracked = lower(record.trackedDownloadState);
  if (tracked === 'importblocked') return 'blocked';
  if (status === 'completed' || tracked.startsWith('import')) return 'importing';
  if (status === 'failed' || tracked.startsWith('failed')) return 'failed';
  const said = [
    record.errorMessage,
    ...(record.statusMessages ?? []).flatMap((m) => [m?.title, ...(m?.messages ?? [])]),
  ];
  if (said.some((text) => /stalled/i.test(String(text ?? '')))) return 'stalled';
  if (status === 'paused') return 'paused';
  if (status === 'queued' || status === 'delay') return 'waiting';
  // Held back until Radarr or Sonarr can reach qBittorrent again.
  if (status === 'downloadclientunavailable') return 'unavailable';
  return 'downloading';
};

// "about 12 min", "about 2 h 5 min". More than a day is what a download says
// in its first moments, before it has any speed, and is not shown.
const duration = (left) => {
  if (left === null || left >= 86400) return null;
  if (left < 60) return 'less than a minute';
  const minutes = Math.ceil(left / 60);
  if (minutes < 60) return `about ${minutes} min`;
  const rest = minutes % 60;
  return `about ${Math.floor(minutes / 60)} h${rest === 0 ? '' : ` ${rest} min`}`;
};

const progress = (record) => {
  const state = stateOf(record);
  if (state === 'importing') return 'downloaded, importing into the library';
  if (state === 'blocked') return 'downloaded, but the import needs your help: look at Activity > Queue';
  if (state === 'waiting') return 'waiting to start';
  if (state === 'unavailable') return 'waiting for the download client';
  if (state === 'failed') return 'stopped with an error';
  const size = Number(record.size);
  const left = Number(record.sizeleft);
  const percent =
    size > 0 && Number.isFinite(left)
      ? `${Math.min(100, Math.max(0, Math.floor(((size - left) / size) * 100)))}%`
      : null;
  if (state === 'stalled' || state === 'paused') return [percent, state].filter(Boolean).join(', ');
  const time = duration(seconds(record.timeleft));
  return [percent, time === null ? null : `${time} left`].filter(Boolean).join(', ') || 'starting';
};

const downloads = new Map();
for (const { json: page } of $input.all()) {
  for (const record of Array.isArray(page?.records) ? page.records : []) {
    if (!record) continue;
    // A release that is held back has no download yet, only its own name.
    const key = lower(record.downloadId).trim() || `release:${record.title ?? record.id}`;
    if (!downloads.has(key)) downloads.set(key, []);
    downloads.get(key).push(record);
  }
}

const two = (number) => String(number).padStart(2, '0');
// The episode, or the seasons when the download has several episodes.
const episodes = (records) => {
  const found = new Map();
  for (const record of records) {
    const season = record.episode?.seasonNumber ?? record.seasonNumber;
    if (!Number.isInteger(season)) continue;
    const episode = record.episode?.episodeNumber;
    found.set(`${season}x${episode ?? record.episodeId ?? ''}`, { season, episode });
  }
  const all = [...found.values()];
  if (all.length === 1 && Number.isInteger(all[0].episode)) return `S${two(all[0].season)}E${two(all[0].episode)}`;
  const seasons = [...new Set(all.map(({ season }) => season))].sort((a, b) => a - b);
  return seasons.map((season) => `S${season}`).join(', ');
};

const name = (records) => {
  const [first] = records;
  const item = isTv ? first.series : first.movie;
  if (!item?.title) return first.title ?? 'Unknown';
  const title = item.year && !/\(\d{4}\)\s*$/.test(item.title) ? `${item.title} (${item.year})` : item.title;
  return isTv ? [title, episodes(records)].filter(Boolean).join(' ') : title;
};

const lines = [...downloads.values()]
  .map((records) => `${name(records)}: ${progress(records[0])}`)
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

return [
  {
    json: {
      title: `${isTv ? 'TV' : 'Film'} downloads: ${lines.length}`,
      empty: `No ${isTv ? 'TV show' : 'film'} is being downloaded right now.`,
      lines,
    },
  },
];
