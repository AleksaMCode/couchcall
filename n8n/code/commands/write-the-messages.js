// Splits a list into messages for the chat.
//
// A message holds at most as many lines as LIST_PER_MESSAGE says. Telegram
// refuses a message of more than 4096 characters, so one that would get longer
// ends earlier. Each message starts with the heading, and says which part it
// is when there are several. Each line gets a bullet, except a note, which
// starts with an empty line.
// Output: one { text } for each message, in order.

const MAX_LENGTH = 4096;
const DEFAULT_LINES = 50;

const { title, empty, lines } = $input.first().json;
if (lines.length === 0) return [{ json: { text: empty } }];

const setting = Math.floor(Number($('Settings').first().json.per_message));
const perMessage = setting > 0 ? setting : DEFAULT_LINES;

// What is left after the heading with its part, such as " (12/34)".
const room = MAX_LENGTH - title.length - 20;

const parts = [];
let length = 0;
for (const item of lines) {
  const line = item.startsWith('\n') ? item : `• ${item}`;
  // No title is this long. Cutting one is better than losing the whole list.
  const text = line.length > room ? `${line.slice(0, room - 1)}…` : line;
  const part = parts[parts.length - 1];
  if (!part || part.length >= perMessage || length + 1 + text.length > room) {
    parts.push([text]);
    length = text.length;
  } else {
    part.push(text);
    length += 1 + text.length;
  }
}

return parts.map((part, index) => {
  const heading = parts.length > 1 ? `${title} (${index + 1}/${parts.length})` : title;
  return { json: { text: [heading, '', ...part].join('\n') } };
});
