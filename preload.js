const { ipcRenderer } = require('electron');

window.addEventListener('DOMContentLoaded', () => {
  let lastTrack = '';
  let lastPlaybackState = '';

  setInterval(() => {
    const metadata = navigator.mediaSession?.metadata;

    if (!metadata) return;

    const playbackState =
    navigator.mediaSession.playbackState;

    const currentTrack =
    `${metadata.artist}-${metadata.title}`;

    if (
      currentTrack !== lastTrack ||
      playbackState !== lastPlaybackState
    ) {
      lastTrack = currentTrack;
      lastPlaybackState = playbackState;

      const artwork =
      metadata.artwork?.find(
        img => img?.src
      )?.src || null;

      ipcRenderer.send('track-update', {
        title: metadata.title,
        artist: metadata.artist,
        album: metadata.album,
        artwork,
        paused: playbackState === 'paused'
      });
    }
  }, 1000);
});
