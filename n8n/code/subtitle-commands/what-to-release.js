// Lists the keys that kept a second command from doing the same work. Those of
// an item another command is busy with are not among them. This runs once the
// work has ended, and also when it could not start.
// Output: one { lock_key } for each.

return $('Leave out what is running')
  .all()
  .map((item) => ({ json: { lock_key: item.json.lock_key } }));
