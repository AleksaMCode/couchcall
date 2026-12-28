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
  assert.deepEqual(targets('Episode update failed?', 1), ['Stopped by the check?']);

  assert.equal(
    condition('Stopped by the check?'),
    "={{ $('Unlock the show').isExecuted && $('Unlock the show').first(0).json.stopped === true }}",
  );
  assert.deepEqual(targets('Stopped by the check?', 0), ['Reply: stopped by the check']);
  assert.deepEqual(targets('Stopped by the check?', 1), ['Episode read failed?']);

  assert.equal(
    condition('Episode read failed?'),
    "={{ $('Get the episodes again').isExecuted && !$('Check the episodes again').isExecuted }}",
  );
  assert.deepEqual(targets('Episode read failed?', 0), ['Reply: Sonarr failed']);
  assert.deepEqual(targets('Episode read failed?', 1), ['Reply: add failed']);
  assert.deepEqual(targets('Reply: stopped by the check', 0), ['Reply to MCP?']);
  assert.equal(reply('Reply: stopped by the check'), "={{ $('Check the episodes again').first(0).json.reply }}");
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
  assert.deepEqual(targets('Reply: episodes not monitored', 0), ['Reply to MCP?']);
  assert.match(reply('Reply: add failed'), /could not add/);
});

test('the reply for a lock that was not released covers the same cases', () => {
  const text = reply('Reply: lock not released');
  assert.match(text, /'start the search for'/);
  assert.match(text, /\$\('Monitor the episodes'\)\.isExecuted \? 'mark the episodes as monitored for'/);
  assert.match(text, /app === 'Radarr' \? 'add' : 'finish the request for'\)/);
  assert.match(text, /stopped === true \? \$\('Check the episodes again'\)\.first\(0\)\.json\.reply \+ ' I'/);
});

test('"could not add" is only said about a film', () => {
  // On the TV path the show is added long before these replies; a failed add
  // of a show has a reply of its own.
  const text = reply('Reply: add failed');
  assert.match(text, /app === 'Radarr'\s+\? 'Radarr could not add '/);
  assert.match(text, /: 'I could not finish the request for '/);
  assert.match(reply('Reply: show not added'), /Sonarr/);
});

test('what is sent to Sonarr after the show lock comes from the fresh episode list', () => {
  const fresh = "$('Check the episodes again').first(0).json";
  assert.ok(node('Monitor the episodes').parameters.jsonBody.includes(`${fresh}.episode_ids`));
  assert.ok(node('Start the search').parameters.jsonBody.includes(`${fresh}.command`));
  assert.equal(condition('Anything left to fetch?'), "={{ $json.recheck === 'ok' }}");
  // An empty answer must still reach the check, or the request would stop
  // with the show lock held.
  assert.equal(node('Get the episodes again').alwaysOutputData, true);
});

test('a failed read of the episodes after the show lock releases both locks and names Sonarr', () => {
  // "Episode read failed?" relies on this: the check runs whenever the read
  // worked, so a read without a check is a read that failed.
  assert.deepEqual(targets('Get the episodes again', 0), ['Check the episodes again']);
  assert.deepEqual(targets('Get the episodes again', 1), ['Unlock the show']);
  assert.deepEqual(targets('Monitoring worked?', 1), ['Release the lock']);
  assert.match(reply('Reply: Sonarr failed'), /couldn't reach Sonarr/);
  assert.match(
    reply('Reply: lock not released'),
    /!\$\('Check the episodes again'\)\.isExecuted \? 'list the episodes of'/,
  );
});

test('the subtitle tags are asked for before the quality profiles, and a failed call names the app', () => {
  assert.deepEqual(targets('Match found?', 0), ["Get Radarr's no-subtitles tag"]);
  assert.deepEqual(targets("Get Radarr's no-subtitles tag", 0), ["Get Radarr's root folders"]);
  assert.deepEqual(targets("Get Radarr's no-subtitles tag", 1), ['Reply: Radarr failed']);
  assert.deepEqual(targets('Show found?', 0), ["Get Sonarr's no-subtitles tag"]);
  assert.deepEqual(targets("Get Sonarr's no-subtitles tag", 0), ["Get Sonarr's subtitles tag"]);
  assert.deepEqual(targets("Get Sonarr's no-subtitles tag", 1), ['Reply: Sonarr failed']);
  assert.deepEqual(targets("Get Sonarr's subtitles tag", 0), ["Get Sonarr's root folders"]);
  assert.deepEqual(targets("Get Sonarr's subtitles tag", 1), ['Reply: Sonarr failed']);
  for (const name of ['Get quality profiles', "Get Sonarr's quality profiles"])
    assert.equal(node(name).executeOnce, true);
});

test('a subtitle tag is created when missing: Radarr and Sonarr return the one that exists', () => {
  // They delete tags that nothing uses, so a tag created once by hand would not last.
  const tags = {
    "Get Radarr's no-subtitles tag": ['subtitles_off_tag', 'no-subs'],
    "Get Sonarr's no-subtitles tag": ['subtitles_off_tag', 'no-subs'],
    "Get Sonarr's subtitles tag": ['subtitles_on_tag', 'subs'],
  };
  for (const [name, [setting, fallback]] of Object.entries(tags)) {
    const { parameters } = node(name);
    assert.equal(parameters.method, 'POST');
    assert.match(parameters.url, /\/api\/v3\/tag$/);
    assert.ok(parameters.jsonBody.includes(`json.${setting} || '${fallback}'`), name);
    assert.equal(node(name).executeOnce, true);
  }
});

test("a show's tags are changed before the show lock, only when they change", () => {
  assert.deepEqual(targets('Radarr or Sonarr?', 1), ["Change the show's tags?"]);
  assert.match(condition("Change the show's tags?"), /tag_changes !== null/);
  assert.deepEqual(targets("Change the show's tags?", 0), ['Take tags off the show']);
  assert.deepEqual(targets("Change the show's tags?", 1), ['Lock the show']);
  assert.deepEqual(targets('Take tags off the show', 0), ['Put tags on the show']);
  assert.deepEqual(targets('Put tags on the show', 0), ['Lock the show']);
});

test("the tag change sends only this request's tags, never the whole list", () => {
  // "replace" would undo what a request for another season of the show changed meanwhile.
  for (const [name, change] of [
    ['Take tags off the show', 'remove'],
    ['Put tags on the show', 'add'],
  ]) {
    const { parameters } = node(name);
    assert.equal(parameters.method, 'PUT');
    assert.match(parameters.url, /\/api\/v3\/series\/editor$/);
    assert.ok(parameters.jsonBody.includes(`.json.tag_changes.${change})`), name);
    assert.equal(node(name).executeOnce, true);
  }
  assert.equal(JSON.stringify(workflow).includes("'replace'"), false);
  // Sonarr answers with the show, so the show lock goes on with one item.
  assert.equal(node('Lock the show').executeOnce, true);
});

test('a failed tag change releases the lock, searches for nothing, and says so', () => {
  assert.deepEqual(targets('Take tags off the show', 1), ['Release the lock']);
  assert.deepEqual(targets('Put tags on the show', 1), ['Release the lock']);
  assert.match(
    reply('Reply: add failed'),
    /\$\('Take tags off the show'\)\.isExecuted && !\$\('Lock the show'\)\.isExecuted/,
  );
  assert.match(reply('Reply: add failed'), /could not change the subtitle setting of/);
});

test('the "Added" reply carries what the request said about subtitles', () => {
  assert.match(reply('Reply: added'), /\$\('Lock the request'\)\.first\(\)\.json\.note \?\? ''/);
});

test('a translation choice that could not be saved is named in the reply, with or without the lock', () => {
  // Every other way to "Release the lock" passes "Radarr or Sonarr?" first.
  for (const name of ['Reply: add failed', 'Reply: lock not released']) {
    const text = reply(name);
    assert.match(
      text,
      /^=\{\{ !\$\('Radarr or Sonarr\?'\)\.isExecuted \? 'I could not save the choice about the AI translation for '/,
    );
    assert.match(text, /so nothing was searched for/);
  }
});

test('the free space is read before anything is added, and once per request', () => {
  for (const [app, before, after] of [
    ['Radarr', "Get Radarr's no-subtitles tag", 'Get quality profiles'],
    ['Sonarr', "Get Sonarr's subtitles tag", "Get Sonarr's quality profiles"],
  ]) {
    const name = `Get ${app}'s root folders`;
    assert.deepEqual(targets(before, 0), [name]);
    assert.deepEqual(targets(name, 0), [after]);
    assert.deepEqual(targets(name, 1), [`Reply: ${app} failed`]);
    // It gives one item per root folder; the step after it must not run for each.
    assert.equal(node(after).executeOnce, true);
  }
});
