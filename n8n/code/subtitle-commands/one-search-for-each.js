// Prepares the searches: one for each subtitle that is missing.
// Output: one { url } for each.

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
