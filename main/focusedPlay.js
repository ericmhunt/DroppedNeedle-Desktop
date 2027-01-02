'use strict';

// Focused Play state sent to the main window. The Enhanced Player deck supplies
// the track and its artist and album links; the preference lives in serverConfig.

function createFocusedPlay({ state, serverConfig }) {
  function focusedPlayState() {
    return {
      open: state.focusedPlayOpen,
      view: serverConfig.getFocusedPlayView(),
      track: state.latestTrack && { ...state.latestTrack, ...state.nowPlayingLinks }
    };
  }

  function sendFocusedPlayState() {
    const { mainWindow } = state;
    if (mainWindow && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('focused-play-state', focusedPlayState());
    }
  }

  return { focusedPlayState, sendFocusedPlayState };
}

module.exports = { createFocusedPlay };
