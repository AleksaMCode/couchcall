// Notes, for the MCP server, why a command started nothing: the title is not
// in the library, there is nothing to do, or something could not be reached.
// The text is the reply the chat would get.
// Output: { key, value }: where the job is kept in Valkey, and what is kept,
// as JSON: { id, command, title, state, text, progress, started_at,
// updated_at }.

const settings = $('Settings').first().json;
const found = $('Find the title').isExecuted ? $('Find the title').first().json : {};
// The title as the library has it, or as it was asked for.
const title = found.ok ? found.name : String($('Command from MCP').first().json.body?.title?.title ?? '');

const state = 'not_started';
const text = String($input.first().json.reply ?? '');
const progress = null;

return [
  {
    json: {
      key: `couchcall:job:${settings.job}`,
      value: JSON.stringify({
        id: settings.job,
        command: settings.command,
        title,
        state,
        text,
        progress,
        started_at: settings.started_at,
        updated_at: new Date().toISOString(),
      }),
    },
  },
];
