// Picks the shows whose episode files are asked for next, for /tv <number>.
//
// Sonarr's list of shows does not say when the latest episode of a show
// arrived. Its episode files do, and they are read one show at a time, so a
// show without any file is left out.
// Output: one { series_id } for each show that has a file.

return $('Get the shows')
  .all()
  .map((item) => item.json)
  .filter((show) => show?.statistics?.episodeFileCount > 0)
  .map((show) => ({ json: { series_id: show.id } }));
