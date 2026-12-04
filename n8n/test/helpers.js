// Runs the code of one Code node the way n8n does, with stand-ins for the
// names n8n provides: $input, $('Node name') and $runIndex.

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const CODE = path.join(__dirname, '..', 'code');
const FIXTURES = path.join(__dirname, 'fixtures');

const asItems = (values) => values.map((json) => ({ json }));

// n8n runs the code of a Code node as the body of an async function, so the
// code is wrapped in one here. It is compiled under the file's own name, which
// makes errors point at the file and lets the coverage report measure it.
//
// The coverage report locates code by its position in the file. To keep every
// position the same, the opening of the function is written over the start of
// the file's first line when that line is a comment long enough to hold it.
// Otherwise the opening goes on a line of its own: the code runs the same, and
// only the coverage of that file is slightly less exact.
const OPENING = '(async($input,$,$runIndex,require)=>{';
const compiled = new Map();
function compile(file) {
  if (!compiled.has(file)) {
    const code = fs.readFileSync(file, 'utf8');
    const filename = pathToFileURL(file).href;
    const firstLine = code.slice(0, code.indexOf('\n'));
    const script =
      firstLine.startsWith('//') && firstLine.length >= OPENING.length + 2
        ? new vm.Script(`${OPENING}//${code.slice(OPENING.length + 2)}\n})`, { filename })
        : new vm.Script(`${OPENING}\n${code}\n})`, { filename, lineOffset: -1 });
    compiled.set(file, script.runInThisContext());
  }
  return compiled.get(file);
}

/**
 * Runs n8n/code/<file> and returns the "json" of each item it outputs.
 *
 * input:    the items the node receives, as plain objects.
 * nodes:    what earlier nodes produced, by node name, as arrays of plain
 *           objects. A node that is not listed counts as not executed, and
 *           reading its items fails, as it does in n8n.
 * runIndex: how often the node has run before in this execution.
 * modules:  stand-ins for modules the code loads with require(), by name.
 */
async function runNode(file, { input = [], nodes = {}, runIndex = 0, modules = {} } = {}) {
  const lookup = (name) => {
    const values = nodes[name];
    if (values === undefined) {
      const missing = () => {
        throw new Error(`Node "${name}" has not been executed`);
      };
      return { isExecuted: false, first: missing, last: missing, all: missing };
    }
    const items = asItems(values);
    return { isExecuted: true, first: () => items[0], last: () => items[items.length - 1], all: () => items };
  };
  const items = asItems(input);
  const $input = { first: () => items[0], last: () => items[items.length - 1], all: () => items };
  const load = (name) => (name in modules ? modules[name] : require(name));
  const output = await compile(path.join(CODE, file))($input, lookup, runIndex, load);
  return output.map((item) => item.json);
}

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));

module.exports = { runNode, fixture };
