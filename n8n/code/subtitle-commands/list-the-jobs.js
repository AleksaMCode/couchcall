// Lists the jobs of the MCP server: the commands about subtitles it started,
// each as its last note says it stands. A note expires a day after it was
// last written.
// Output: { ok: true, jobs }, the newest first, or only the job with the id
// that was asked for. { ok: false, text } when Valkey could not be read.

const wanted = String($('Jobs from MCP').first().json.body?.id ?? '').trim();
const read = $input.first()?.json ?? {};
if (read.error !== undefined) {
  return [{ json: { ok: false, text: "I couldn't reach Valkey, which keeps track of the jobs. Try again later." } }];
}

const parse = (value) => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};
const jobs = Object.entries(read)
  .filter(([key]) => key.startsWith('couchcall:job:'))
  .map(([, value]) => parse(value))
  .filter((job) => job !== null && typeof job === 'object' && typeof job.id === 'string')
  .filter((job) => wanted === '' || job.id === wanted)
  .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));

return [{ json: { ok: true, jobs } }];
