const videoFiles = [
  'bg1.mp4',
  'bg2.mp4',
  'bg3.mp4',
  'bg4.mp4',
  'bg5.mp4',
  'bg6.mp4'
];

const videoLayers = [
  document.getElementById('bg-video-a'),
  document.getElementById('bg-video-b')
].filter(Boolean);

let currentVideoIndex = Math.floor(Math.random() * videoFiles.length);
let activeLayer = null;
let isTransitioning = false;

function loadVideo(video, source) {
  return new Promise((resolve, reject) => {
    const handleReady = () => {
      cleanup();
      resolve();
    };

    const handleError = () => {
      cleanup();
      reject(new Error(`Unable to load background video: ${source}`));
    };

    const cleanup = () => {
      video.removeEventListener('canplay', handleReady);
      video.removeEventListener('error', handleError);
    };

    video.pause();
    video.src = source;
    video.addEventListener('canplay', handleReady, { once: true });
    video.addEventListener('error', handleError, { once: true });
    video.load();

    if (video.readyState >= 3) {
      handleReady();
    }
  });
}

async function showBackgroundVideo(index) {
  if (videoLayers.length < 2 || videoFiles.length === 0 || isTransitioning) {
    return;
  }

  isTransitioning = true;
  currentVideoIndex = index % videoFiles.length;

  const nextLayer = activeLayer === videoLayers[0]
    ? videoLayers[1]
    : videoLayers[0];
  const previousLayer = activeLayer;

  try {
    await loadVideo(nextLayer, videoFiles[currentVideoIndex]);
    nextLayer.currentTime = 0;
    nextLayer.muted = true;
    await nextLayer.play();

    nextLayer.classList.add('is-active');
    if (previousLayer) {
      previousLayer.classList.remove('is-active');
      setTimeout(() => {
        previousLayer.pause();
        previousLayer.removeAttribute('src');
        previousLayer.load();
      }, 1100);
    }

    activeLayer = nextLayer;
  } catch (error) {
    console.warn(error.message);
  } finally {
    isTransitioning = false;
  }
}

if (videoLayers.length > 0) {
  showBackgroundVideo(currentVideoIndex);

  // Rotate clips on a fixed five-second schedule, regardless of clip length.
  setInterval(() => {
    showBackgroundVideo(currentVideoIndex + 1);
  }, 5000);
}

const form = document.getElementById('url-form');
const serverUrlInput = document.getElementById('server-url');
const validationMessage = document.getElementById('validation-message');
const statusMessage = document.getElementById('message');
const statusMessageText = document.getElementById('message-text');

function markInvalidInput() {
  serverUrlInput.classList.add('is-invalid');
  serverUrlInput.setAttribute('aria-invalid', 'true');
}

function showValidationMessage(text) {
  validationMessage.textContent = text;
  validationMessage.classList.add('is-visible');
  markInvalidInput();
}

function clearValidationMessage() {
  validationMessage.textContent = '';
  validationMessage.classList.remove('is-visible');
  serverUrlInput.classList.remove('is-invalid');
  serverUrlInput.removeAttribute('aria-invalid');
}

function showStatusMessage(text, type = 'error') {
  statusMessageText.textContent = text;
  statusMessage.classList.toggle('is-checking', type === 'checking');
  statusMessage.classList.add('is-visible');
}

function clearStatusMessage() {
  statusMessageText.textContent = '';
  statusMessage.classList.remove('is-visible', 'is-checking');
}

serverUrlInput.addEventListener('input', () => {
  clearValidationMessage();
  clearStatusMessage();
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const url = serverUrlInput.value.trim();

  if (!url) {
    clearStatusMessage();
    showValidationMessage('Please fill out this field.');
    serverUrlInput.focus();
    return;
  }

  if (!serverUrlInput.validity.valid) {
    clearValidationMessage();
    showStatusMessage('Please enter a valid URL.');
    markInvalidInput();
    serverUrlInput.focus();
    return;
  }

  clearValidationMessage();
  showStatusMessage('Checking DroppedNeedle site...', 'checking');

  try {
    const verification = await window.serverAPI.verifyServerUrl(url);

    if (!verification.valid) {
      showStatusMessage(verification.message);
      markInvalidInput();
      serverUrlInput.focus();
      return;
    }

    await window.serverAPI.setServerUrl(verification.url);
    showStatusMessage('URL verified. Loading DroppedNeedle...', 'checking');
    window.serverAPI.reloadApp();
  } catch (error) {
    console.error('Unable to save server URL:', error);
    showStatusMessage('Unable to save the URL. Please try again.');
    markInvalidInput();
  }
});

window.addEventListener('DOMContentLoaded', async () => {
  const url = await window.serverAPI.getServerUrl();

  if (url) {
    serverUrlInput.value = url;
  }
});
