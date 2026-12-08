// Ends the run when showing the progress of downloads is turned off.
//
// The workflow starts every minute. With the setting off it stops here,
// before it asks Radarr and Sonarr anything.
// Output: the settings, or nothing.

const settings = $input.first().json;
const off = ['false', '0', 'no', 'off'].includes(
  String(settings.progress ?? '')
    .trim()
    .toLowerCase(),
);
return off ? [] : [{ json: settings }];
