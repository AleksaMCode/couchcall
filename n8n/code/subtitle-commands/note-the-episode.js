// Notes, for the MCP server, which file is being translated, and for a season
// how many of its episodes are done. This runs before each translation.
// Output: { key, value }: where the job is kept in Valkey, and what is kept,
// as JSON: { id, command, title, state, text, progress, started_at,
// updated_at }.

const settings = $('Settings').first().json;
const found = $('Find the title').isExecuted ? $('Find the title').first().json : {};
// The title as the library has it, or as it was asked for.
const title = found.ok ? found.name : String($('Command from MCP').first().json.body?.title?.title ?? '');

const state = 'running';
const items = $('Leave out what is running').all();
const { text } = items[0].json;
const { short } = $('One at a time').first(1).json;
const progress = items.length > 1 ? `${$runIndex} of ${items.length} episodes done, now ${short}` : null;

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
