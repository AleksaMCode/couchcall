// Puts a request of the MCP server into the form of the model's answer.
//
// In the chat a model reads the message and says what is asked for. The MCP
// server is called by a model already, and gets the title, the year and the
// rest as fields of their own. They are handed to "Check request" the way the
// model's answer is, so the same rules apply to both, and every later step
// finds the request where it always is.
// Output: { choices: [{ message: { content } }] }, as OpenRouter answers.

const fields = $('Request from MCP').first().json.body?.request;
const given = fields !== null && typeof fields === 'object' && !Array.isArray(fields) ? fields : {};
const or = (value) => value ?? null;

const answer = {
  intent: 'download',
  reason: null,
  media_type: or(given.media_type),
  title: or(given.title),
  year: or(given.year),
  season: or(given.season),
  episode: or(given.episode),
  resolution: or(given.resolution),
  // The replies are in English, as they are for a message in English.
  language: 'en',
  subtitles: or(given.subtitles),
  translate: or(given.translate),
};

return [{ json: { choices: [{ message: { content: JSON.stringify(answer) } }] } }];
