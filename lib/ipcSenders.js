// Every IPC handler checks the expected view, its main frame, and its trusted document.
// The views are read on each call because they are created and destroyed at runtime.
function isMainFrameSender(event, webContents) {
  return Boolean(
    webContents &&
    event?.sender === webContents &&
    event.senderFrame &&
    event.senderFrame === webContents.mainFrame
  );
}

function isMainFrameFromOrigin(event, webContents, expectedOrigin) {
  if (!isMainFrameSender(event, webContents)) return false;

  try {
    return new URL(event.senderFrame.url).origin === expectedOrigin;
  } catch {
    return false;
  }
}

// Display capture requests name the requesting frame instead of sending an IPC event, so they use the same frame rules.
function isDisplayCaptureFromOrigin(request, webContents, expectedOrigin) {
  return isMainFrameFromOrigin({ sender: webContents, senderFrame: request?.frame }, webContents, expectedOrigin);
}

function createSenderGuards(getViews, expectedDocuments) {
  const isViewSender = (event, view, expectedDocument) => {
    if (!isMainFrameSender(event, view?.webContents)) return false;

    try {
      const actual = new URL(event.senderFrame.url);
      const expected = new URL(expectedDocument);
      return actual.protocol === expected.protocol &&
        actual.host === expected.host &&
        actual.pathname === expected.pathname;
    } catch {
      return false;
    }
  };

  return {
    isShellSender(event) {
      return isViewSender(event, getViews().shell, expectedDocuments.shell);
    },
    isLaunchSender(event) {
      return isViewSender(event, getViews().launch, expectedDocuments.launch);
    },
    isSettingsSender(event) {
      return isViewSender(event, getViews().settings, expectedDocuments.settings);
    },
    isLocalContentSender(event) {
      const views = getViews();
      return [
        ['launch', views.launch],
        ['settings', views.settings],
        ['serverError', views.serverError]
      ].some(([name, view]) =>
        isViewSender(event, view, expectedDocuments[name])
      );
    }
  };
}

module.exports = {
  createSenderGuards,
  isDisplayCaptureFromOrigin,
  isMainFrameFromOrigin
};
