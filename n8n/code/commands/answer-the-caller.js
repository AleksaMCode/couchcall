// Writes the answer for the MCP server, which gets it as the response to its
// call: the webhook answers with what the last step of the run gives.
//
// The list comes in one piece. The split into messages is for Telegram only.
// Output: { ok: true, title, empty, lines }, or { ok: false, text } when
// Radarr or Sonarr could not be reached.

const item = $input.first().json;
if (!Array.isArray(item.lines)) return [{ json: { ok: false, text: String(item.text ?? '') } }];

return [{ json: { ok: true, title: item.title, empty: item.empty, lines: item.lines } }];
