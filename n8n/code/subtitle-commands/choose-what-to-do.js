// Works out which films or episodes the command has something to do for.
//
// For /subtitles that is every one Bazarr still misses a subtitle for, in the
// languages of its profile. For /translate it is every one with a subtitle
// file in the language to translate from, and no subtitle in the language to
// translate to. The languages that stop an automatic translation
// (SUBTITLE_TRANSLATE_SKIP_IF) do not count: this one was asked for. For
// /transcribe it is the one film or episode, unless it already has a subtitle
// file in the language the message names.
// Output: { ok: false, reply } when there is nothing to do, or one item
// { ok: true, media, id, series_id, name, lock_key, lock_seconds, ... } for
// each film or episode. With /subtitles it has searches, the subtitles to
// look for; with /translate it has path, the file to translate; with
// /transcribe it has video, the file to listen to. skipped, on each item,
// says why the other episodes are left out.

const { request } = $('Check the answer').first().json;
const found = $('Find the title').first().json;
const fail = (reply) => [{ json: { ok: false, reply } }];

const two = (number) => String(number).padStart(2, '0');
const languageName = (code) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code;
  } catch {
    return code;
  }
};
const list = (names) => {
  const shown = names.slice(0, 30);
  return names.length > shown.length
    ? `${shown.join(', ')} and ${names.length - shown.length} more`
    : new Intl.ListFormat('en').format(shown);
};

const isFilm = found.media === 'movie';
const titles = ($('Ask Bazarr about the title').first().json.data ?? [])
  .filter(
    (title) => isFilm || (title.season === found.season && (found.episode === null || title.episode === found.episode)),
  )
  .map((title) => ({
    id: isFilm ? title.radarrId : title.sonarrEpisodeId,
    // Within a season an episode is named alone, "S02E03".
    short: isFilm ? found.name : `S${two(title.season)}E${two(title.episode)}`,
    name: isFilm ? found.name : `${found.title} S${two(title.season)}E${two(title.episode)}`,
    episode: title.episode ?? 0,
    // A forced subtitle only covers the parts spoken in another language.
    subtitles: (title.subtitles ?? []).filter((subtitle) => !subtitle.forced),
    missing: title.missing_subtitles ?? [],
    // Where the video is, as Bazarr sees it.
    video: title.path ?? null,
  }))
  .sort((a, b) => a.episode - b.episode);
if (titles.length === 0) {
  return fail(
    isFilm
      ? `Bazarr does not list ${found.name} yet. Try again in a few minutes.`
      : `${found.name} has not been downloaded, or Bazarr does not list it yet.`,
  );
}

const single = titles.length === 1;
const item = (title, rest) => ({
  json: {
    ok: true,
    media: found.media,
    id: title.id,
    series_id: isFilm ? null : found.id,
    short: title.short,
    name: title.name,
    lock_key: `couchcall:subtitle-command:${request.command}:${isFilm ? 'movie' : 'episode'}:${title.id}`,
    ...rest,
  },
});

if (request.command === 'transcribe') {
  const [title] = titles;
  const language_name = request.language ? languageName(request.language) : null;
  if (!title.video) return fail(`Bazarr does not say where the video of ${found.name} is. Try again in a few minutes.`);
  // The new file would have the name of the one that is there.
  const there = title.subtitles.some(
    (subtitle) => subtitle.path && String(subtitle.code2 ?? '').toLowerCase() === request.language,
  );
  if (there) return fail(`${found.name} already has ${language_name} subtitles.`);
  return [
    item(title, {
      // Longer than "Check the transcription" waits.
      lock_seconds: 6 * 3600 + 600,
      video: title.video,
      language: request.language,
      language_name,
    }),
  ];
}

if (request.command === 'subtitles') {
  // Without a profile Bazarr looks for nothing, and cannot be made to.
  const profile = $('Ask Bazarr for the profile').first().json.data?.[0]?.profileId;
  if (profile === null || profile === undefined) {
    return fail(
      `Subtitles are turned off for ${found.title}: it has no language profile in Bazarr. Choose one for it there, then try again.`,
    );
  }
  const open = titles.filter((title) => title.missing.length > 0);
  if (open.length === 0) {
    const has = [
      ...new Set(titles.flatMap((title) => title.subtitles.map((subtitle) => languageName(subtitle.code2)))),
    ].sort();
    return fail(
      `No subtitles are missing for ${found.name}.${single && has.length > 0 ? ` It has ${list(has)}.` : ''}`,
    );
  }
  const count = open.reduce((sum, title) => sum + title.missing.length, 0);
  return open.map((title) =>
    item(title, {
      // Longer than "Check the subtitles" waits, so that the note is there for
      // as long as a subtitle can come in.
      lock_seconds: 3600 + count * 120,
      searches: title.missing.map((language) => ({
        code2: language.code2,
        forced: language.forced === true,
        hi: language.hi === true,
        label: `${languageName(language.code2)}${language.forced ? ' (forced)' : language.hi ? ' (hearing impaired)' : ''}`,
      })),
    }),
  );
}

const from_name = languageName(request.from);
const to_name = languageName(request.to);
const has = (title, language) =>
  title.subtitles.filter((subtitle) => String(subtitle.code2 ?? '').toLowerCase() === language);
// The file to translate. One without descriptions of sounds is preferred.
const source = (title) =>
  has(title, request.from)
    .filter((subtitle) => subtitle.path)
    .sort((a, b) => Number(a.hi === true) - Number(b.hi === true))[0];

const done = titles.filter((title) => has(title, request.to).length > 0);
const rest = titles.filter((title) => !done.includes(title));
const open = rest.filter(source);
const inside = rest.filter((title) => !source(title) && has(title, request.from).length > 0);
const without = rest.filter((title) => has(title, request.from).length === 0);

if (single && open.length === 0) {
  if (done.length > 0) return fail(`${found.name} already has ${to_name} subtitles.`);
  if (inside.length > 0) {
    return fail(
      `${found.name} has ${from_name} subtitles only inside the video file, and I can only translate from a file of their own.`,
    );
  }
  return fail(
    `${found.name} has no ${from_name} subtitles to translate. Send "/subtitles ${found.name}" to look for them.`,
  );
}

const names = (group) => list(group.map((title) => title.short));
const skipped = [
  done.length > 0 ? `• ${to_name} subtitles are already there: ${names(done)}` : null,
  inside.length > 0 ? `• ${from_name} subtitles only inside the video file: ${names(inside)}` : null,
  without.length > 0 ? `• No ${from_name} subtitles: ${names(without)}` : null,
].filter(Boolean);
if (open.length === 0) return fail(`Nothing to translate for ${found.name}.\n${skipped.join('\n')}`);

return open.map((title) =>
  item(title, {
    // A translation takes minutes, and the episodes are done one by one.
    lock_seconds: 3600 + open.length * 900,
    path: source(title).path,
    skipped,
    from_name,
    to_name,
  }),
);
