// Writes the answer for the MCP server, which gets it as the response to its
// call: the webhook answers with what the last step of the run gives.
//
// The text is the reply the chat would get. added says whether the film, the
// season or the episode was added and is being searched for.
// Nothing follows this step. The look after a while, which tells a chat that
// nothing was found yet, is for the chat only: the MCP server asks for the
// downloads when it wants to know.
// Output: { ok: true, added, text }.

const text = String($input.first().json.reply ?? '');

return [{ json: { ok: true, added: $('Reply: added').isExecuted, text } }];
