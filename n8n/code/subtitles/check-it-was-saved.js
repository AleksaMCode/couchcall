// Checks that Bazarr saved the translated subtitle.
//
// Bazarr accepts an uploaded file before it has written it, and it may first
// align it with the sound of the video, which takes minutes. So Bazarr is
// asked again every half minute, until the film or episode has a subtitle
// file in the language translated to.
// Output: { state: 'saved', text }, { state: 'wait' } to ask again, or
// { state: 'failed', text } when it took too long.

const message = $('Read the message').first().json;
const { name, to_name } = $('Decide what to do').first().json;
const answer = $input.first().json;

// How often Bazarr is asked: 20 times, half a minute apart, is ten minutes.
const TRIES = 20;

const saved = (answer.data?.[0]?.subtitles ?? []).some(
  (subtitle) => !subtitle.forced && subtitle.path && String(subtitle.code2 ?? '').toLowerCase() === message.to,
);
if (saved) return [{ json: { state: 'saved', text: `AI-translated ${to_name} subtitles added for ${name}.` } }];

if ($runIndex < TRIES - 1) return [{ json: { state: 'wait' } }];

const why = Array.isArray(answer.data)
  ? "Bazarr did not save the file. Look at Bazarr's log"
  : 'could not reach Bazarr';
return [{ json: { state: 'failed', text: `AI-powered translation failed for ${name}: ${why}.` } }];
