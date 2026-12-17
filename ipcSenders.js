// Every IPC handler checks that the request came from the WebContents it expects.
// The views are read on each call because they are created and destroyed at runtime.
function createSenderGuards(getViews) {
  const isViewSender = (sender, view) =>
    Boolean(view && view.webContents && sender === view.webContents);

  return {
    isShellSender(sender) {
      return isViewSender(sender, getViews().shell);
    },
    isLaunchSender(sender) {
      return isViewSender(sender, getViews().launch);
    },
    isLocalContentSender(sender) {
      const views = getViews();
      return [views.launch, views.settings, views.serverError].some(view =>
        isViewSender(sender, view)
      );
    }
  };
}

module.exports = {
  createSenderGuards
};
