# n8n workflow

`workflows/request.json`, `workflows/events.json`, `workflows/progress.json`, `workflows/commands.json`, `workflows/subtitles.json` and `workflows/subtitle-commands.json` are the workflows that n8n runs. The first handles a message from the chat; the second receives events from Radarr and Sonarr and reports them in the chat; the third runs every minute and writes into the message about a download how far it is; the fourth answers the `/films` and `/tv` commands; the fifth translates a subtitle that Bazarr saved, when none exists in the language wanted; the sixth answers the `/subtitles`, `/translate` and `/transcribe` commands; it runs the fifth to translate, and asks the transcriber service to make subtitles from the sound of a video. They are imported as they are; the [setup guide](../docs/setup.md#10-n8n) has the commands.

The first, the fourth and the sixth also have a webhook for the optional MCP server ([step 16](../docs/setup.md#16-use-couchcall-from-an-llm-client-optional)). A call through it skips the model that reads a message, and is answered in the response or noted in Valkey instead of being written to the chat.

## Where the code is

n8n stores the JavaScript of a Code node as one long string inside the workflow file, which is hard to read, review and test. So that code is kept in files of its own, and a script copies it into the workflow files.

```
n8n/
  workflows/request.json     the workflows n8n imports
  workflows/events.json
  workflows/progress.json
  workflows/commands.json
  workflows/subtitles.json
  workflows/subtitle-commands.json
  code/request/*.js          the code of their Code nodes, one file per node,
  code/events/*.js           one folder per workflow
  code/progress/*.js
  code/commands/*.js
  code/subtitles/*.js
  code/subtitle-commands/*.js
  test/*.test.js             tests for that code
  sync.js                    copies the code files into the workflow files
```

A node named "Check request" in `workflows/request.json` belongs to `code/request/check-request.js`: the node's name in lower case, with hyphens.

A workflow file always contains the code as well, so n8n needs nothing but that one file. Everything else in it (the other nodes, connections, positions, notes) is edited in n8n and exported, as usual.

## Changing the code

You need [Node.js](https://nodejs.org/) 22.5 or newer. Nothing has to be installed with npm.

1. Edit the file in `code/request/`.
2. Copy it into the workflow file:

   ```bash
   make workflow
   ```

3. Run the tests:

   ```bash
   make test-workflow
   ```

4. Commit the code file and its workflow file together, then import and publish that workflow on the server again.

The tests check that the workflow file and the code files match, so a change to one without the other fails in CI.

To see how much of each code file the tests cover, and which lines no test reaches:

```bash
make coverage-workflow
```

`make test` and `make coverage` run these together with the relay's tests.

## Formatting

The code files, the tests and `sync.js` are formatted with [Prettier](https://prettier.io/). It is not installed into the repository: `npx` fetches the version named in the Makefile the first time it is used.

```bash
make fmt-workflow          # format, then copy the code files into the workflow file
make fmt-check-workflow    # change nothing; report files that are not formatted
```

Prettier is a formatter, not a linter: it settles how the code is laid out and does not look for mistakes in it. The pipeline runs the second command. The settings are in `.prettierrc.json`. `.prettierignore` keeps Prettier away from `workflows/`, which `sync.js` writes in its own form, and from the test fixtures.

## Changing the workflow in n8n

After changing nodes or connections in the n8n editor, export the workflow and replace its file in `workflows/` with it. If you also edited the code of a Code node there, write it back to the code files:

```bash
node n8n/sync.js --extract
```

Then run `make workflow`, which puts the file into the form the check expects, and `make test-workflow`.

A new Code node needs its code file: `--extract` creates it. A renamed or deleted Code node leaves its old file behind, and the check names it so you can delete it.

## How the code files differ from ordinary JavaScript

n8n runs the code of a Code node as the body of a function. So a file ends with a `return` at the top level, and uses names that n8n provides: `$input` for the items the node receives, `$('Node name')` for what an earlier node produced, and `$runIndex`. An editor may mark these as errors.

The tests run each file the same way, with stand-ins for those names (`test/helpers.js`). The files in `test/fixtures/sonarr-lookup/` are answers of Sonarr's series lookup, cut down to the fields the code reads. They come from real lookups, with every title replaced by a made-up one; titles that were the same are still the same, and endings such as "(US)" or "(2005)" are kept. The tests use made-up titles throughout, and the documentation uses films old enough to be in the public domain.
