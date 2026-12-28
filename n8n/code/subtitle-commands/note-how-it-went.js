// Notes, for the MCP server, how the work of a command ended. The text is what
// the chat would be told.
// Output: { key, value }: where the job is kept in Valkey, and what is kept,
// as JSON: { id, command, title, state, text, progress, started_at,
// updated_at }.

const settings = $('Settings').first().json;
const found = $('Find the title').isExecuted ? $('Find the title').first().json : {};
// The title as the library has it, or as it was asked for.
const title = found.ok ? found.name : String($('Command from MCP').first().json.body?.title?.title ?? '');

const state = 'done';
const text = String($input.first().json.text ?? '');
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
