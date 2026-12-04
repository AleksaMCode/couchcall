#!/usr/bin/env node
// Keeps the JavaScript of n8n Code nodes in files of their own.
//
// n8n stores the code of a Code node as one long string inside the workflow
// file. Here that code lives in n8n/code/<workflow>/<node name>.js, where it
// can be read, reviewed and tested, and this script copies it into the
// workflow file. The workflow file stays complete, so it is imported into n8n
// as it is.
//
//   node n8n/sync.js            copy the code files into the workflow files
//   node n8n/sync.js --check    change nothing; fail if they differ
//   node n8n/sync.js --extract  the other way: write the code files from the
//                               workflow files (after editing code in n8n)
//
// A node named "Check request" in workflows/request.json belongs to
// code/request/check-request.js. Everything else in a workflow file (other
// nodes, connections, positions) is left as it is.

'use strict';

const fs = require('fs');
const path = require('path');

const WORKFLOWS = path.join(__dirname, 'workflows');
const CODE = path.join(__dirname, 'code');
const CODE_NODE = 'n8n-nodes-base.code';

const mode = process.argv[2] ?? '--write';
if (!['--write', '--check', '--extract'].includes(mode) || process.argv.length > 3) {
  console.error('Usage: node n8n/sync.js [--check | --extract]');
  process.exit(2);
}

// "Get Sonarr's quality profiles" -> "get-sonarr-s-quality-profiles"
const fileName = (nodeName) =>
  `${nodeName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}.js`;

// Git may check files out with Windows line endings; n8n gets "\n".
const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const shown = (file) => path.relative(process.cwd(), file).split(path.sep).join('/');

const problems = [];
let changed = 0;

for (const workflowFile of fs
  .readdirSync(WORKFLOWS)
  .filter((name) => name.endsWith('.json'))
  .sort()) {
  const workflowPath = path.join(WORKFLOWS, workflowFile);
  const codeDir = path.join(CODE, path.basename(workflowFile, '.json'));
  const original = read(workflowPath);
  const workflow = JSON.parse(original);
  const codeNodes = workflow.nodes.filter((node) => node.type === CODE_NODE);

  const expected = new Map();
  let collision = false;
  for (const node of codeNodes) {
    const name = fileName(node.name);
    if (expected.has(name)) {
      problems.push(
        `${shown(workflowPath)}: nodes "${expected.get(name).name}" and "${node.name}" would share ${name}`,
      );
      collision = true;
      continue;
    }
    expected.set(name, node);
  }
  // Two nodes with one file: there is no telling whose code the file holds, so
  // nothing of this workflow is written in either direction.
  if (collision) continue;

  if (mode === '--extract') {
    fs.mkdirSync(codeDir, { recursive: true });
    for (const [name, node] of expected) {
      const target = path.join(codeDir, name);
      const current = fs.existsSync(target) ? read(target) : null;
      if (current !== node.parameters.jsCode) {
        fs.writeFileSync(target, node.parameters.jsCode);
        console.log(`wrote ${shown(target)}`);
        changed += 1;
      }
    }
  } else {
    for (const [name, node] of expected) {
      const source = path.join(codeDir, name);
      if (!fs.existsSync(source)) {
        problems.push(`${shown(workflowPath)}: node "${node.name}" has no code file ${shown(source)}`);
        continue;
      }
      const code = read(source);
      if (code !== node.parameters.jsCode) {
        if (mode === '--check')
          problems.push(`${shown(source)} differs from node "${node.name}" in ${shown(workflowPath)}`);
        node.parameters.jsCode = code;
      }
    }
    const updated = `${JSON.stringify(workflow, null, 2)}\n`;
    if (updated !== original) {
      if (mode === '--check') {
        // Also catches a workflow file that is not formatted the way this script writes it.
        if (!problems.some((problem) => problem.includes(shown(workflowPath)))) {
          problems.push(`${shown(workflowPath)} is not in the form this script writes`);
        }
      } else {
        fs.writeFileSync(workflowPath, updated);
        console.log(`updated ${shown(workflowPath)}`);
        changed += 1;
      }
    }
  }

  // A code file that no node uses is a renamed or deleted node left behind.
  const present = fs.existsSync(codeDir) ? fs.readdirSync(codeDir).filter((name) => name.endsWith('.js')) : [];
  for (const name of present) {
    if (!expected.has(name))
      problems.push(`${shown(path.join(codeDir, name))} belongs to no Code node in ${shown(workflowPath)}`);
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  if (mode === '--check') console.error('\nRun "node n8n/sync.js" to copy the code files into the workflow files.');
  process.exit(1);
}
if (mode === '--check') console.log('Workflow files and code files match.');
else if (changed === 0) console.log('Nothing to change.');
