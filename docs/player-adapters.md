# Player adapters

All adapters implement the shared `PlayerAdapter` contract in `extension/src/adapters/types.ts`. They expose stable source/content identity, a snapshot, async play, pause, seek, playback-rate access, buffering/seek event subscription and cleanup. The content script picks a single active adapter instance and re-detects after SPA navigation/player replacement.

## YouTube

The adapter recognizes `youtube.com/watch?v=…`, `/live/…`, `/shorts/…`, `/embed/…` and `youtu.be/…`, then binds to the actual `#movie_player` API. It refuses room join when no supported player or content ID is present. Player behavior may vary under experiments, account restrictions and browser policies; autoplay rejection is surfaced as “Click to synchronize.”

## Generic HTML5

The extension requests permission for the current origin only after the user clicks “Enable on this site.” It chooses a visible media element with valid dimensions/duration and prioritizes current playback, ready state and rendered area. Hidden previews and unrelated short clips are not selected. Native video controls are observed; playback events become local intents only when the user has host permission on the server.

## Unsupported platforms

Netflix, Prime Video and Disney+ are not implemented or advertised. No DRM, protected page state, cookies or decrypted media are accessed. Unsupported or inaccessible players get an honest incompatibility message instead of pretend controls.
