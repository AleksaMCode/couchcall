// Leaves out the films and episodes that an earlier command is still busy with.
//
// Each one was counted under its own key just before. Only the first to count
// it gets a 1. A key is deleted when its command has finished, and expires by
// itself when the command broke off. A second translation of the same file
// would cost money and bring nothing. One that could not be counted is left out
// too, so the counts are matched by their key and not by their place.
// Output: { ok: false, reply }, or the items that are free, with text, what to
// tell the chat, added to each.

const { request } = $('Check the answer').first().json;
const found = $('Find the title').first().json;
const counts = Object.assign({}, ...$input.all().map((item) => item.json));
const items = $('Choose what to do')
  .all()
  .map((item) => item.json);
const free = items.filter((item) => Number(counts[item.lock_key]) === 1);

const search = request.command === 'subtitles';
const sound = request.command === 'transcribe';
if (free.length === 0) {
  return [
    {
      json: {
        ok: false,
        reply: sound
          ? `I'm already making subtitles for ${found.name} from its sound.`
          : search
            ? `I'm already looking for subtitles for ${found.name}.`
            : `I'm already translating the subtitles of ${found.name}.`,
      },
    },
  ];
}

const isSeason = found.media === 'tv' && found.episode === null;
const episodes = isSeason ? `, ${free.length} episode${free.length === 1 ? '' : 's'}` : '';
let text;
if (sound) {
  const { language_name } = free[0];
  const spoken = language_name ? `, which I'm told is in ${language_name}` : '';
  text = `Making subtitles for ${found.name} with AI, from its sound${spoken}. This takes a while. I'll tell you when they are ready.`;
} else if (search) {
  const languages = [...new Set(free.flatMap((item) => item.searches.map(({ label }) => label)))].sort();
  text = `Looking for subtitles for ${found.name}${episodes}: ${new Intl.ListFormat('en').format(languages)}. I'll tell you what was found.`;
} else {
  const { from_name, to_name, skipped } = free[0];
  text = `Starting AI-powered translation of the subtitles for ${found.name}${episodes}, from ${from_name} to ${to_name}.`;
  if (skipped.length > 0) text += `\nLeft out:\n${skipped.join('\n')}`;
}
return free.map((item) => ({ json: { ...item, text } }));
