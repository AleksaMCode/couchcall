// Puts a command of the MCP server into the form of the model's answer.
//
// In the chat a model reads which title the message names. The MCP server is
// called by a model already, and gets the title and the rest as fields of
// their own. They are handed to "Check the answer" the way the model's answer
// is, so the same rules apply to both.
// language is the one to translate from, or the one spoken in the video.
// Output: { choices: [{ message: { content } }] }, as OpenRouter answers.

const fields = $('Command from MCP').first().json.body?.title;
const given = fields !== null && typeof fields === 'object' && !Array.isArray(fields) ? fields : {};
const or = (value) => value ?? null;

const answer = {
  title: or(given.title),
  written: null,
  media_type: or(given.media_type),
  year: or(given.year),
  season: or(given.season),
  episode: or(given.episode),
  from: or(given.language),
  several: false,
};

return [{ json: { choices: [{ message: { content: JSON.stringify(answer) } }] } }];
