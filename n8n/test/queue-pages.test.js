// The queues of Radarr and Sonarr are read page by page. Sonarr answers a
// page after the last one with the last one again, so the reading has to stop
// at the last page, also when that page is full.

'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const queues = ['commands', 'progress'].flatMap((file) =>
  require(`../workflows/${file}.json`)
    .nodes.filter((node) => /\/queue\?pageSize=/.test(node.parameters.url ?? ''))
    .map((node) => ({ name: `${file}: ${node.name}`, parameters: node.parameters })),
);

// The pages that are asked for when the queue holds this many records.
const pagesRead = ({ url, options }, totalRecords) => {
  const { completeExpression, maxRequests } = options.pagination.pagination;
  const complete = new Function('$response', `return (${completeExpression.replace(/^=\{\{|\}\}$/g, '')});`);
  const pageSize = Number(/pageSize=(\d+)/.exec(url)[1]);
  const last = Math.max(1, Math.ceil(totalRecords / pageSize));
  for (let asked = 1; asked <= maxRequests; asked++) {
    const page = Math.min(asked, last);
    const length = Math.min(pageSize, totalRecords - (page - 1) * pageSize);
    if (complete({ body: { page, pageSize, totalRecords, records: Array(length).fill({}) } })) return asked;
  }
  return maxRequests;
};

test('every queue is read to its last page and not further', () => {
  assert.equal(queues.length, 4);
  for (const { name, parameters } of queues) {
    for (const [records, pages] of [
      [0, 1],
      [5, 1],
      [200, 1],
      [201, 2],
      [400, 2],
      [401, 3],
    ]) {
      assert.equal(pagesRead(parameters, records), pages, `${name}, ${records} records`);
    }
  }
});

test('an answer that is no page of a queue ends the reading', () => {
  for (const { parameters } of queues) {
    const { completeExpression } = parameters.options.pagination.pagination;
    const complete = new Function('$response', `return (${completeExpression.replace(/^=\{\{|\}\}$/g, '')});`);
    assert.equal(complete({ body: {} }), true);
  }
});
