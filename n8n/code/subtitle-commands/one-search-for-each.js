// Prepares the searches: one for each subtitle that is missing.
//
// Nothing is searched for when a note of "What to note" could not be written:
// the titles are then released and the chat is told to try again.
// Output: one { url } for each, or nothing.

if ($input.all().length < $('What to note').all().length) return [];

const base = String($('Settings').first().json.bazarr_url ?? '').replace(/\/+$/, '');
const flag = (value) => (value ? 'True' : 'False');

return $('Leave out what is running')
  .all()
  .flatMap(({ json: item }) =>
    item.searches.map(({ code2, forced, hi }) => {
      const title =
        item.media === 'movie'
          ? `movies/subtitles?radarrid=${item.id}`
          : `episodes/subtitles?seriesid=${item.series_id}&episodeid=${item.id}`;
      return {
        json: {
          url: `${base}/api/${title}&language=${encodeURIComponent(code2)}&forced=${flag(forced)}&hi=${flag(hi)}`,
        },
      };
    }),
  );
