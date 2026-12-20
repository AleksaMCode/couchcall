// Notes that the subtitles Bazarr is about to fetch are not to be translated.
//
// Bazarr reports every subtitle it saves to the subtitles workflow, which
// translates one when the language wanted is missing. /subtitles only asks for
// the download, so that workflow looks for this note first. The note expires
// by itself; what the request for the title said about a translation stays as
// it was.
// Output: one { key, seconds } for each film or episode.

return $('Leave out what is running')
  .all()
  .map(({ json: item }) => ({
    json: {
      key: `couchcall:only-download:${item.media === 'movie' ? 'movie' : 'episode'}:${item.id}`,
      seconds: item.lock_seconds,
    },
  }));
