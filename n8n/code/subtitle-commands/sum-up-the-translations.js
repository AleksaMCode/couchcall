// Writes the message about the translations once all of them have ended.
// Output: { text }.

const found = $('Find the title').first().json;
const { to_name } = $('Leave out what is running').first().json;
const results = $input.all().map((item) => item.json);

if (found.media === 'movie' || found.episode !== null) return [{ json: { text: results[0].text } }];

const saved = results.filter((result) => result.saved);
const failed = results.filter((result) => !result.saved);
const count = failed.length === 0 ? `all ${saved.length}` : `${saved.length} of ${results.length}`;
const lines = failed.slice(0, 20).map((result) => `• ${result.text}`);
if (failed.length > lines.length) lines.push(`and ${failed.length - lines.length} more`);
return [
  {
    json: {
      text: [`AI-translated ${to_name} subtitles added for ${found.name}: ${count} episodes.`, ...lines].join('\n'),
    },
  },
];
