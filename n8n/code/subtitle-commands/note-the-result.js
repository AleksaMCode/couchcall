// Notes how the translation of one film or episode ended.
//
// The subtitles workflow gives back the last message it would have sent. It
// gives back nothing when it found nothing to do, and an error when it broke
// off.
// Output: { short, name, saved, text }.

const { short, name, to_name } = $('One at a time').first(1).json;
const answer = $input.first()?.json ?? {};

let text = `AI-powered translation failed for ${name}: the subtitles workflow stopped with an error. Look at its executions in n8n.`;
if (typeof answer.text === 'string') text = answer.text;
else if (answer.error === undefined) text = `${name} got ${to_name} subtitles in the meantime. Nothing was translated.`;

return [{ json: { short, name, saved: answer.state === 'saved', text } }];
