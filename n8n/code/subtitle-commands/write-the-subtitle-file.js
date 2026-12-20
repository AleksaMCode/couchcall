// Puts the entries that Bazarr read from a subtitle file back into the form of
// such a file, which is what the subtitles workflow takes.
//
// A file Bazarr could not read becomes an empty one. The subtitles workflow
// then says that the file could not be read.
// Output: { language, id, series_id, srt }, the same as what Bazarr sends
// after it saved a subtitle.

const { request } = $('Check the answer').first().json;
const item = $('One at a time').first(1).json;
const entries = $input.first().json.data;

const two = (number) => String(number).padStart(2, '0');
const time = (at) => {
  const total = Number(at?.total_seconds) || 0;
  const clock = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60].map(two).join(':');
  return `${clock},${String(Math.floor((Number(at?.microseconds) || 0) / 1000)).padStart(3, '0')}`;
};
const srt = (Array.isArray(entries) ? entries : [])
  // "\N" is a line break in files of the ASS format.
  .map(
    (entry, index) =>
      `${index + 1}\n${time(entry.start)} --> ${time(entry.end)}\n${String(entry.content ?? '').replace(/\\N/g, '\n')}\n`,
  )
  .join('\n');

return [{ json: { language: request.from, id: item.id, series_id: item.series_id, srt } }];
