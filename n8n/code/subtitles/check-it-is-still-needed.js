// Checks, just before the translation is handed to Bazarr, that it is still needed.
//
// The calls to the model take minutes. In that time Bazarr may have found a
// subtitle in the language translated to, or in one of the other languages
// wanted. Handing the translation over then would put it in the place of that
// subtitle, and Bazarr would stop looking for the language. So Bazarr is asked
// once more, and the translation is dropped when one of them is there now.
// Output: { needed: true, srt }, or { needed: false, text }.

const message = $('Read the message').first().json;
const { name } = $('Decide what to do').first().json;
const title = $input.first().json.data?.[0] ?? {};

// A forced subtitle does not count: it only covers the parts spoken in
// another language.
const has = new Set(
  (title.subtitles ?? [])
    .filter((subtitle) => !subtitle.forced)
    .map((subtitle) => String(subtitle.code2 ?? '').toLowerCase()),
);

if (message.stop.some((language) => has.has(language))) {
  return [
    {
      json: {
        needed: false,
        text: `A subtitle for ${name} was found in the meantime. The AI translation was not saved.`,
      },
    },
  ];
}

return [{ json: { needed: true, srt: $('Check the translation').first().json.srt } }];
