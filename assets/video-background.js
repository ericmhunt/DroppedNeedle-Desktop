// Background clips are rotated through two video elements for seamless fades.
const videoFiles = [
  'bg1.mp4',
  'bg2.mp4',
  'bg3.mp4',
  'bg4.mp4',
  'bg5.mp4',
  'bg6.mp4'
];

// Two layers allow the next clip to load before the current one is removed.
const videoLayers = [
  document.getElementById('bg-video-a'),
  document.getElementById('bg-video-b')
].filter(Boolean);

let currentVideoIndex = Math.floor(Math.random() * videoFiles.length);
let activeLayer = null;
let isTransitioning = false;

// Resolve only after a clip can play, and remove listeners on either outcome.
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

// Load and crossfade the requested clip while preventing overlapping swaps.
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

// Start the first clip and keep the backdrop moving on a fixed schedule.
if (videoLayers.length > 0) {
  showBackgroundVideo(currentVideoIndex);

  // Rotate clips on a fixed five-second schedule, regardless of clip length.
  setInterval(() => {
    showBackgroundVideo(currentVideoIndex + 1);
  }, 5000);
}
