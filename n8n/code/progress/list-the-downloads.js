// Lists the downloads that Radarr and Sonarr have in their queues.
//
// Each tells how large a download is, how much is left, how long that will
// take, and whether something is wrong with it. A season pack is in Sonarr's
// queue once per episode, each time with the numbers of the whole download,
// so a download is taken once. A long queue arrives in several pages, one
// item for each.
// Output: one { key, id, percent, seconds_left, state } for each download, or
// nothing. state is 'downloading', 'stalled', 'paused', 'waiting',
// 'unavailable', 'importing', 'blocked' or 'failed'.

const pages = [...$('Get the Radarr queue').all(), ...$('Get the Sonarr queue').all()].map((item) => item.json);
const records = pages.flatMap((page) => (Array.isArray(page?.records) ? page.records : []));

const lower = (value) => String(value ?? '').toLowerCase();

// "00:12:30", or "1.02:00:00" with days in front.
const seconds = (timeleft) => {
  const match = /^(?:(\d+)\.)?(\d{1,2}):(\d{2}):(\d{2})/.exec(String(timeleft ?? ''));
  if (!match) return null;
  const [days, hours, minutes, secs] = match.slice(1).map((part) => Number(part ?? 0));
  return ((days * 24 + hours) * 60 + minutes) * 60 + secs;
};

const state = (record) => {
  const status = lower(record.status);
  const tracked = lower(record.trackedDownloadState);
  // Downloaded, but Radarr or Sonarr will not import it by themselves, for
  // example because they cannot tell which film the files belong to.
  if (tracked === 'importblocked') return 'blocked';
  if (status === 'completed' || tracked.startsWith('import')) return 'importing';
  if (status === 'failed' || tracked.startsWith('failed')) return 'failed';
  // A torrent nobody can be reached for is reported as a warning with a text.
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

const downloads = new Map();
for (const record of records) {
  const id = lower(record?.downloadId).trim();
  if (id === '' || downloads.has(id)) continue;
  const size = Number(record.size);
  const left = Number(record.sizeleft);
  const percent =
    size > 0 && Number.isFinite(left) ? Math.min(100, Math.max(0, Math.floor(((size - left) / size) * 100))) : null;
  downloads.set(id, {
    key: `couchcall:dl:${id}`,
    id,
    percent,
    seconds_left: seconds(record.timeleft),
    state: state(record),
  });
}

return [...downloads.values()].map((json) => ({ json }));
