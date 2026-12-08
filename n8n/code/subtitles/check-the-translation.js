// Checks what the model returned, and builds the translated subtitle file.
//
// Every line has to come back under its number, or it cannot be put at its
// time. A call whose answer is incomplete, or that failed, is made once more.
// If lines are still missing after that, no file is written: a subtitle with
// holes is worse than none.
// Output: { state: 'again', body } for each call to repeat, or
// { state: 'done', srt }, or { state: 'failed', text }.

const message = $('Read the message').first().json;
const { name } = $('Decide what to do').first().json;
const calls = $('Split into calls')
  .all()
  .map((item) => item.json);

const repeated = $('Translate again').isExecuted;
const answers = [...$('Translate').all(), ...(repeated ? $('Translate again').all() : [])].map((item) => item.json);

// The lines of an answer. An answer that is an error, was cut off or is not
// in the agreed form has none.
const linesOf = (answer) => {
  try {
    const lines = JSON.parse(answer.choices[0].message.content).lines;
    return Array.isArray(lines) ? lines : [];
  } catch {
    return [];
  }
};

// One or more lines of text, with no empty line among them: an empty line
// ends an entry in a subtitle file.
const tidy = (text) =>
  String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');

const wanted = new Set(calls.flatMap((call) => call.ids));
const translated = new Map();
for (const line of answers.flatMap(linesOf)) {
  if (!wanted.has(line?.id) || translated.has(line.id) || typeof line.text !== 'string') continue;
  if (tidy(line.text) !== '') translated.set(line.id, tidy(line.text));
}

const incomplete = calls.filter((call) => call.ids.some((id) => !translated.has(id)));

if (incomplete.length === 0) {
  const srt = message.entries
    .map((entry, index) => `${index + 1}\n${entry.time}\n${translated.get(index + 1) ?? entry.text}\n`)
    .join('\n');
  return [{ json: { state: 'done', srt } }];
}

if (!repeated) return incomplete.map((call) => ({ json: { state: 'again', body: call.body } }));

// An answer without "choices" is an error from the model's side or no answer
// at all.
const last = $('Translate again')
  .all()
  .map((item) => item.json);
const why = last.some((answer) => !Array.isArray(answer.choices))
  ? 'could not reach the model'
  : 'the model did not return every line';
return [{ json: { state: 'failed', text: `AI-powered translation failed for ${name}: ${why}.` } }];
