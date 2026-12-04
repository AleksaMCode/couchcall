'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

// Which reply a failed step ends in is decided by the connections of the
// workflow, not by code, so these tests read the workflow file.
const workflow = require('../workflows/request.json');

const node = (name) => workflow.nodes.find((candidate) => candidate.name === name);
const targets = (name, output) => workflow.connections[name].main[output].map((to) => to.node);
const condition = (name) => node(name).parameters.conditions.conditions[0].leftValue;
const reply = (name) => node(name).parameters.assignments.assignments[0].value;

test('after the request lock is released, the reply names the step that failed', () => {
  assert.deepEqual(targets('Release the lock', 0), ['Search failed?']);

  assert.equal(condition('Search failed?'), "={{ $('Start the search').isExecuted }}");
  assert.deepEqual(targets('Search failed?', 0), ['Reply: search failed']);
  assert.deepEqual(targets('Search failed?', 1), ['Episode update failed?']);

  assert.equal(condition('Episode update failed?'), "={{ $('Monitor the episodes').isExecuted }}");
  assert.deepEqual(targets('Episode update failed?', 0), ['Reply: episodes not monitored']);
  assert.deepEqual(targets('Episode update failed?', 1), ['Nothing left to fetch?']);

  assert.equal(
    condition('Nothing left to fetch?'),
    "={{ $('Unlock the show').isExecuted && $('Unlock the show').first().json.nothing_left === true }}",
  );
  assert.deepEqual(targets('Nothing left to fetch?', 0), ['Reply: nothing left to fetch']);
  assert.deepEqual(targets('Nothing left to fetch?', 1), ['Reply: add failed']);
  assert.deepEqual(targets('Reply: nothing left to fetch', 0), ['Send reply']);
  assert.equal(reply('Reply: nothing left to fetch'), "={{ $('Check the episodes again').first().json.reply }}");
});

test('the search starts only after "Monitor the episodes" worked', () => {
  // "Episode update failed?" relies on this: a search that did not start
  // although "Monitor the episodes" ran means that step failed.
  assert.deepEqual(targets('Monitor the episodes', 0), ['Unlock the show']);
  assert.deepEqual(targets('Monitoring worked?', 0), ['Start the search']);
  const startsTheSearch = Object.entries(workflow.connections)
    .filter(([, outputs]) => outputs.main.some((output) => (output ?? []).some((to) => to.node === 'Start the search')))
    .map(([name]) => name);
  assert.deepEqual(startsTheSearch, ['Monitoring worked?']);
});

test('the reply for a failed episode update names the step and what Sonarr may have kept', () => {
  const text = reply('Reply: episodes not monitored');
  assert.match(text, /could not mark the episodes of .* as monitored/);
  assert.match(text, /may already be monitored in Sonarr/);
  assert.deepEqual(targets('Reply: episodes not monitored', 0), ['Send reply']);
  assert.match(reply('Reply: add failed'), /could not add/);
});

test('the reply for a lock that was not released covers the same cases', () => {
  const text = reply('Reply: lock not released');
  assert.match(text, /'start the search for'/);
  assert.match(text, /\$\('Monitor the episodes'\)\.isExecuted \? 'mark the episodes as monitored for'/);
  assert.match(text, /: 'add'\)/);
  assert.match(text, /nothing_left === true \? .* \+ ' is already in the library\. I'/);
});

test('what is sent to Sonarr after the show lock comes from the fresh episode list', () => {
  const fresh = "$('Check the episodes again').first().json";
  assert.ok(node('Monitor the episodes').parameters.jsonBody.includes(`${fresh}.episode_ids`));
  assert.ok(node('Start the search').parameters.jsonBody.includes(`${fresh}.command`));
  assert.equal(condition('Anything left to fetch?'), "={{ $json.recheck === 'ok' }}");
  // An empty answer must still reach the check, or the request would stop
  // with the show lock held.
  assert.equal(node('Get the episodes again').alwaysOutputData, true);
});
