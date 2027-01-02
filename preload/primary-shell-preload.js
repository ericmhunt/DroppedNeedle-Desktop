const { ipcRenderer, webFrame } = require('electron');

if (ipcRenderer.sendSync('primary-shell-preload-authorized')) {
  let settingsOpen = false;
  let backdrop;
  let focusedPlay = null;
  let focusedPlayArtFrame = null;
  let focusedPlayArtwork = null;
  let focusedPlayTitle = null;
  let focusedPlayArtist = null;
  let focusedPlayAlbum = null;
  let focusedPlayArtistLink = null;
  let focusedPlayAlbumLink = null;
  let focusedPlayBackdrop = null;
  let focusedPlayBackdropArt = null;
  let focusedPlayClose = null;

  const focusedPlayScrollKeys = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
  const syncFocusedPlayBottom = () => {
    const bar = document.querySelector('[data-dn-live-player], [data-dn-empty-player], [data-part="player-bar"]:not([data-dn-player-husk])');
    const rect = bar?.getBoundingClientRect();
    const bottom = rect?.height > 0 ? Math.ceil(window.innerHeight - rect.top) : 0;
    document.documentElement.style.setProperty('--dn-focused-bottom', `${bottom}px`);
  };
  let focusedPlayBottomFrame = 0;
  // The Enhanced Player bar can mount, move or resize after the overlay opens, so its edge is re-measured while the overlay is in use.
  const scheduleFocusedPlayBottom = () => {
    if (focusedPlayBottomFrame) return;
    focusedPlayBottomFrame = requestAnimationFrame(() => {
      focusedPlayBottomFrame = 0;
      syncFocusedPlayBottom();
    });
  };
  const focusedPlayLayoutObserver = new MutationObserver(scheduleFocusedPlayBottom);
  const setFocusedPlayArtwork = (image, src) => {
    if (!src) {
      image.removeAttribute('src');
      delete image.dataset.artwork;
      return;
    }
    if (image.dataset.artwork === src) return;
    image.dataset.artwork = src;
    // The large album-art view requests the same cover at 1200px; the original address is the fallback.
    const url = new URL(src, window.location.href);
    if (url.searchParams.has('size')) {
      url.searchParams.set('size', '1200');
      image.onerror = () => { image.onerror = null; image.src = src; };
      image.src = url.toString();
    } else {
      image.onerror = null;
      image.src = src;
    }
  };

  // Focused Play resets the Listening Room drawer tabs, so Queue, Lyrics and Sound only reopen over the overlay on demand.
  // Returns the drawer whose close was requested, or null when the drawer was left open (another tab, or no drawer).
  const closeListeningRoomDrawer = () => {
    const tab = document.querySelector('.dn-side-drawer [id^="player-drawer-tab-"][aria-selected="true"]');
    if (!['queue', 'lyrics', 'eq'].includes(tab?.id.slice('player-drawer-tab-'.length))) return null;
    const close = document.querySelector('.dn-side-drawer button[aria-label^="Close"]');
    const drawer = close?.closest('.dn-side-drawer') ?? null;
    close?.click();
    return drawer;
  };
  // The LED meter fills the Focused Play overlay in place of the artwork. The service plays through an <audio> element in this same page, so the
  // shell reads that element's output. Web Audio mutes an element unless its context runs, so routing waits for a running context.
  const focusedPlayBandCount = 48;
  const focusedPlayLedRows = 24;
  const focusedPlayLowHz = 30;
  const focusedPlayHighHz = 16000;
  // Rows the peak cap drops per frame. It falls slower than the level so the caps hang in the air like the FFT reference.
  const focusedPlayPeakFall = 0.015;
  // Bands are log-spaced, and each takes the loudest bin in its slice so the low bands keep their own bins.
  const focusedPlayBandBins = (binHz, binCount) => {
    const ratio = focusedPlayHighHz / focusedPlayLowHz;
    return Array.from({ length: focusedPlayBandCount }, (_, band) => {
      const start = focusedPlayLowHz * ratio ** (band / focusedPlayBandCount);
      const end = focusedPlayLowHz * ratio ** ((band + 1) / focusedPlayBandCount);
      const first = Math.min(binCount - 1, Math.floor(start / binHz));
      return [first, Math.min(binCount, Math.max(first + 1, Math.ceil(end / binHz)))];
    });
  };
  let focusedPlayVisualizerOn = false;
  let focusedPlayVisualizerFrame = 0;
  let focusedPlayVisualizerCanvas = null;
  let focusedPlayVisualizerToggle = null;
  let focusedPlayVisualizerTogglePath = null;
  let focusedPlayCanvasContext = null;
  let focusedPlayVisualizerSize = { width: 0, height: 0 };
  let focusedPlayAudioContext = null;
  let focusedPlayAnalyser = null;
  let focusedPlayBins = null;
  let focusedPlayBytes = null;
  let focusedPlayCaptureStream = null;
  let focusedPlayCaptureSource = null;
  let focusedPlayCaptureRequest = 0;
  const focusedPlayLevels = new Float32Array(focusedPlayBandCount);
  const focusedPlayPeaks = new Float32Array(focusedPlayBandCount);
  // The main process approves this capture only while Focused Play is open, and returns this page's audio alone.
  // The stream feeds the analyser only, so playback keeps its own path to the output.
  const stopFocusedPlayCapture = () => {
    focusedPlayCaptureRequest += 1;
    focusedPlayCaptureSource?.disconnect();
    focusedPlayCaptureSource = null;
    focusedPlayCaptureStream?.getTracks().forEach(track => track.stop());
    focusedPlayCaptureStream = null;
  };
  const startFocusedPlayCapture = () => {
    const request = ++focusedPlayCaptureRequest;
    navigator.mediaDevices.getDisplayMedia({ audio: true, video: true })
      .then(stream => {
        if (request !== focusedPlayCaptureRequest) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        // getDisplayMedia always includes video, and the meter only reads audio, so the video track is released at once.
        stream.getVideoTracks().forEach(track => track.stop());
        focusedPlayCaptureStream = stream;
        focusedPlayCaptureSource = focusedPlayAudioContext.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
        focusedPlayCaptureSource.connect(focusedPlayAnalyser);
      })
      .catch(error => {
        if (request !== focusedPlayCaptureRequest) return;
        console.warn('[Focused Play visualizer] audio capture unavailable', error);
        stopFocusedPlayVisualizer();
      });
  };
  const focusedPlayEnsureAnalyser = () => {
    if (focusedPlayAnalyser) return true;
    try {
      const audioContext = new AudioContext();
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      // The analyser is only processed while it reaches the output, so it runs through a silent gain.
      const silence = audioContext.createGain();
      silence.gain.value = 0;
      analyser.connect(silence);
      silence.connect(audioContext.destination);
      focusedPlayBins = focusedPlayBandBins(audioContext.sampleRate / analyser.fftSize, analyser.frequencyBinCount);
      focusedPlayBytes = new Uint8Array(analyser.frequencyBinCount);
      // A suspended context silences the routed playback, so it is resumed rather than left suspended.
      audioContext.addEventListener('statechange', () => {
        if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
      });
      focusedPlayAudioContext = audioContext;
      focusedPlayAnalyser = analyser;
      return true;
    } catch {
      return false;
    }
  };
  const sampleFocusedPlayBands = () => {
    focusedPlayAnalyser.getByteFrequencyData(focusedPlayBytes);
    focusedPlayBins.forEach(([start, end], band) => {
      let loudest = 0;
      for (let bin = start; bin < end; bin += 1) loudest = Math.max(loudest, focusedPlayBytes[bin]);
      const level = (loudest / 255) * focusedPlayLedRows;
      focusedPlayLevels[band] = level;
      focusedPlayPeaks[band] = Math.max(level, focusedPlayPeaks[band] - focusedPlayPeakFall);
    });
  };
  // The lower LEDs take DroppedNeedle's flair colour (--dn-frit in assets/launch.css). The shell page does not load that stylesheet, so the two theme values are repeated here.
  const focusedPlayFlairColor = () => (document.documentElement.dataset.theme === 'light' ? '#4f8f2a' : '#b8ef64');
  // The LED colours follow the album art when its pixels can be read. Without art, or when the image is cross-origin, they keep the fixed DroppedNeedle flair, lime and yellow steps.
  const focusedPlayPeakColor = '#b8ef64';
  let focusedPlayPaletteSource = null;
  let focusedPlayPalette = null;
  const focusedPlayLuminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const focusedPlayChroma = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b);
  const focusedPlayColorDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const focusedPlayHueGap = (a, b) => {
    const gap = Math.abs(a - b) % (2 * Math.PI);
    return Math.min(gap, 2 * Math.PI - gap);
  };
  const buildFocusedPlayPalette = image => {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, size, size);
    const { data } = context.getImageData(0, 0, size, size);
    // Saliency is local brightness contrast, so edges and detail such as a ring outline score high and flat areas score low.
    const luminance = new Float32Array(size * size);
    for (let p = 0; p < luminance.length; p += 1) luminance[p] = focusedPlayLuminance([data[p * 4], data[p * 4 + 1], data[p * 4 + 2]]);
    const at = (x, y) => luminance[Math.min(size - 1, Math.max(0, y)) * size + Math.min(size - 1, Math.max(0, x))];
    const saliency = new Float32Array(size * size);
    let peak = 0;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const contrast = Math.abs(4 * at(x, y) - at(x - 1, y) - at(x + 1, y) - at(x, y - 1) - at(x, y + 1));
        saliency[y * size + x] = contrast;
        peak = Math.max(peak, contrast);
      }
    }
    if (peak > 0) {
      for (let p = 0; p < saliency.length; p += 1) saliency[p] /= peak;
    }
    const buckets = new Map();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      // Pixels group into 4-bit buckets per channel, so near-identical shades count as one colour.
      const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      const bucket = buckets.get(key) ?? { count: 0, sum: [0, 0, 0], saliency: 0 };
      bucket.count += 1;
      bucket.sum[0] += data[i];
      bucket.sum[1] += data[i + 1];
      bucket.sum[2] += data[i + 2];
      bucket.saliency += saliency[i >> 2];
      buckets.set(key, bucket);
    }
    const total = [...buckets.values()].reduce((sum, bucket) => sum + bucket.count, 0);
    // Buckets within the pick distance of a larger one merge into it, so a shade split across buckets (such as a ring's edge) still counts as one colour.
    const clusters = [];
    for (const bucket of [...buckets.values()].sort((a, b) => b.count - a.count)) {
      const color = bucket.sum.map(channel => channel / bucket.count);
      const cluster = clusters.find(candidate => focusedPlayColorDistance(candidate.sum.map(channel => channel / candidate.count), color) < 48);
      if (cluster) {
        cluster.count += bucket.count;
        cluster.sum = cluster.sum.map((channel, i) => channel + bucket.sum[i]);
        cluster.saliency += bucket.saliency;
      } else {
        clusters.push({ count: bucket.count, sum: [...bucket.sum], saliency: bucket.saliency });
      }
    }
    const swatches = clusters.map(cluster => {
      const color = cluster.sum.map(channel => channel / cluster.count);
      const [lightness, , hue] = focusedPlayOklch(color);
      return { color, share: cluster.count / total, chroma: focusedPlayChroma(color), saliency: cluster.saliency / cluster.count, lightness, hue };
    });
    // A swatch pops when it is saturated and sits on edges or detail. Flat areas still count at half weight, so plain art keeps its colours. Near-black and brown only fill in when the art has no vivid colours to offer.
    const vividScore = swatch => swatch.chroma * (0.5 + swatch.saliency);
    const neutralScore = swatch => swatch.share * (0.5 + focusedPlayLuminance(swatch.color) / 255);
    // An accent is saturated, from dark up to just short of white. Darker colours need strong saturation, so dark brown and grey never take a slot while a dark vivid red does. Near-white is kept out of the accents and only used when nothing else is left.
    const isAccent = swatch => swatch.lightness >= 0.3 && swatch.lightness < 0.85 && swatch.chroma >= (swatch.lightness >= 0.45 ? 30 : 100);
    const isNearWhite = swatch => swatch.lightness >= 0.85;
    const picks = [];
    const addSwatches = (ranked, limit, hueGap = 0) => {
      for (const swatch of ranked) {
        if (picks.length === limit) break;
        if (picks.every(pick => focusedPlayColorDistance(pick.color, swatch.color) >= 48 && focusedPlayHueGap(pick.hue, swatch.hue) >= hueGap)) picks.push(swatch);
      }
    };
    // Vivid picks sit at least 20 degrees apart in hue, so a run of similar blues cannot take every slot and push out a contrasting red.
    addSwatches(swatches.filter(swatch => swatch.share >= 0.005 && isAccent(swatch)).sort((a, b) => vividScore(b) - vividScore(a)), 5, Math.PI / 9);
    const byNeutral = (a, b) => neutralScore(b) - neutralScore(a);
    if (picks.length < 2) addSwatches([...swatches.filter(swatch => !isNearWhite(swatch)).sort(byNeutral), ...swatches.filter(isNearWhite).sort(byNeutral)], 2);
    if (picks.length < 2) return null;
    // Every picked colour gets the same block of rows, however much of the artwork it covers.
    const stops = picks.sort((a, b) => focusedPlayLuminance(a.color) - focusedPlayLuminance(b.color)).map(pick => ({
      lch: focusedPlayOklch(pick.color),
      weight: 1,
    }));
    const weightSum = stops.reduce((sum, stop) => sum + stop.weight, 0);
    let start = 0;
    for (const stop of stops) {
      stop.center = start + stop.weight / weightSum / 2;
      start += stop.weight / weightSum;
    }
    return stops;
  };
  const sampleFocusedPlayPalette = src => {
    if (focusedPlayPaletteSource === src) return;
    focusedPlayPaletteSource = src;
    focusedPlayPalette = null;
    if (!src) return;
    const image = new Image();
    // A cross-origin cover without CORS headers cannot be read back, so the fixed steps stay in place.
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      if (focusedPlayPaletteSource !== src) return;
      try {
        focusedPlayPalette = buildFocusedPlayPalette(image);
      } catch (error) {
        console.warn('[Focused Play visualizer] artwork colours unavailable', error);
      }
    };
    image.onerror = () => console.warn('[Focused Play visualizer] artwork could not be sampled', src);
    image.src = src;
  };
  // Colours blend in OKLCH, which keeps each hue vivid, where sRGB mixing turns the midpoint grey. Each colour is an anchor at the
  // centre of its block, and rows ease between neighbouring anchors so no band has a hard edge.
  const focusedPlaySmooth = t => {
    const x = Math.min(1, Math.max(0, t));
    return x * x * (3 - 2 * x);
  };
  const focusedPlayLinear = channel => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const focusedPlayGamma = channel => {
    const c = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, c)) * 255);
  };
  const focusedPlayOklch = ([r, g, b]) => {
    const R = focusedPlayLinear(r);
    const G = focusedPlayLinear(g);
    const B = focusedPlayLinear(b);
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, Math.hypot(A, Bb), Math.atan2(Bb, A)];
  };
  const focusedPlayLinearRgb = ([L, C, h]) => {
    const A = C * Math.cos(h);
    const B = C * Math.sin(h);
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const s = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    ];
  };
  const focusedPlayRgb = lch => focusedPlayLinearRgb(lch).map(focusedPlayGamma);
  const focusedPlayInGamut = lch => focusedPlayLinearRgb(lch).every(channel => channel >= 0 && channel <= 1);
  // A colour outside sRGB loses chroma along its own lightness and hue until it fits, so its hue holds instead of the channels clipping.
  const focusedPlayFitLch = ([L, C, h]) => {
    if (focusedPlayInGamut([L, C, h])) return [L, C, h];
    let low = 0;
    let high = C;
    for (let step = 0; step < 16; step += 1) {
      const mid = (low + high) / 2;
      if (focusedPlayInGamut([L, mid, h])) low = mid;
      else high = mid;
    }
    return [L, low, h];
  };
  // The light theme caps lightness at 0.6 and doubles chroma, so pale art colours read against the cream backdrop. Stops already darker keep their lightness.
  const focusedPlayLightLch = ([L, C, h]) => focusedPlayFitLch([Math.min(L, 0.6), C * 2, h]);
  const focusedPlayMix = (from, to, t) => {
    let turn = to[2] - from[2];
    if (turn > Math.PI) turn -= Math.PI * 2;
    if (turn < -Math.PI) turn += Math.PI * 2;
    return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + turn * t];
  };
  const focusedPlayStopColor = (stops, fraction) => {
    let index = 0;
    while (index + 1 < stops.length && fraction > stops[index + 1].center) index += 1;
    if (index + 1 === stops.length) return `rgb(${focusedPlayRgb(stops[index].lch).join(', ')})`;
    const t = focusedPlaySmooth((fraction - stops[index].center) / (stops[index + 1].center - stops[index].center));
    return `rgb(${focusedPlayRgb(focusedPlayMix(stops[index].lch, stops[index + 1].lch, t)).join(', ')})`;
  };
  // The cached stops keep the artwork's own colours. The light theme reads adjusted copies at draw time, so a theme switch recolours the LEDs without resampling the cover.
  const focusedPlayThemedStops = stops => (document.documentElement.dataset.theme === 'light'
    ? stops.map(stop => ({ ...stop, lch: focusedPlayLightLch(stop.lch) }))
    : stops);
  const focusedPlayRowColors = flair => {
    const stops = focusedPlayPalette && focusedPlayThemedStops(focusedPlayPalette);
    return Array.from({ length: focusedPlayLedRows }, (_, row) => {
      if (stops) return focusedPlayStopColor(stops, row / (focusedPlayLedRows - 1));
      const fraction = (row + 1) / focusedPlayLedRows;
      if (fraction <= 0.6) return flair;
      return fraction <= 0.85 ? '#b8e04a' : '#f5c542';
    });
  };
  // Each displayed column takes a run of neighbouring bands and shows the loudest of them, so a narrow view keeps the peaks.
  const focusedPlayColumnBands = (column, columns) => [
    Math.floor((column * focusedPlayBandCount) / columns),
    Math.floor(((column + 1) * focusedPlayBandCount) / columns),
  ];
  const drawFocusedPlayVisualizer = () => {
    const { width, height } = focusedPlayVisualizerSize;
    const context = focusedPlayCanvasContext;
    context.clearRect(0, 0, width, height);
    const pad = Math.round(Math.min(width, height) * 0.04);
    const innerWidth = width - pad * 2;
    const innerHeight = height - pad * 2;
    // One pitch serves both axes, so neighbouring dots are equally far apart. The rows fill the height, and the columns are as many
    // as fit the width at that pitch, centred. Bands beyond that count merge into their neighbours.
    const pitch = innerHeight / focusedPlayLedRows;
    const columns = Math.max(1, Math.min(focusedPlayBandCount, Math.floor(innerWidth / pitch)));
    const left = pad + (innerWidth - columns * pitch) / 2;
    const dotRadius = pitch * 0.31;
    const flair = focusedPlayFlairColor();
    const rowColors = focusedPlayRowColors(flair);
    // Each lit LED gets a faint 2px ring just inside its edge, so the dot keeps its size. Dark and midnight themes only; the light theme keeps plain dots.
    const outlined = document.documentElement.dataset.theme !== 'light';
    context.strokeStyle = 'rgba(184, 239, 100, 0.35)';
    context.lineWidth = 2;
    for (let column = 0; column < columns; column += 1) {
      const [first, end] = focusedPlayColumnBands(column, columns);
      let level = 0;
      let peak = 0;
      for (let band = first; band < end; band += 1) {
        level = Math.max(level, focusedPlayLevels[band]);
        peak = Math.max(peak, focusedPlayPeaks[band]);
      }
      const litRows = Math.round(level);
      const peakRow = Math.round(peak);
      const x = left + (column + 0.5) * pitch;
      for (let row = 0; row < Math.max(litRows, peakRow); row += 1) {
        const isPeak = row === peakRow - 1 && peakRow > litRows;
        if (row >= litRows && !isPeak) continue;
        context.fillStyle = isPeak ? focusedPlayPeakColor : rowColors[row];
        const y = pad + innerHeight - (row + 0.5) * pitch;
        context.beginPath();
        context.arc(x, y, dotRadius, 0, Math.PI * 2);
        context.fill();
        if (outlined) {
          context.beginPath();
          context.arc(x, y, dotRadius - 1, 0, Math.PI * 2);
          context.stroke();
        }
      }
    }
  };
  // The canvas fills the whole overlay, so it is sized from its own box and redraws at the new size.
  const syncFocusedPlayVisualizerSize = () => {
    const canvas = focusedPlayVisualizerCanvas;
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    focusedPlayCanvasContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    focusedPlayVisualizerSize = { width, height };
  };
  const runFocusedPlayVisualizer = () => {
    if (!focusedPlayVisualizerOn) return;
    sampleFocusedPlayBands();
    drawFocusedPlayVisualizer();
    focusedPlayVisualizerFrame = requestAnimationFrame(runFocusedPlayVisualizer);
  };
  // The toggle names the view it switches to. It sets no aria-pressed, because a pressed state would contradict a label that changes with the view.
  const syncFocusedPlayVisualizerToggle = () => {
    const toggle = focusedPlayVisualizerToggle;
    if (!toggle) return;
    const label = focusedPlayVisualizerOn ? 'Show album art' : 'Show visualizer';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    focusedPlayVisualizerTogglePath.setAttribute('d', focusedPlayVisualizerOn
      ? 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0M21 15l-3.086-3.086a2 2 0 0 0-2.828 0L6 21'
      : 'M5 19V11M10 19V5M15 19v-6M20 19V9');
  };
  const startFocusedPlayVisualizer = () => {
    if (!focusedPlayEnsureAnalyser()) return;
    focusedPlayAudioContext.resume().catch(error => console.warn('[Focused Play visualizer] resume failed', error));
    focusedPlayVisualizerOn = true;
    focusedPlay.setAttribute('data-visualizer', '');
    syncFocusedPlayVisualizerToggle();
    document.documentElement.classList.add('dn-focused-visualizer');
    syncFocusedPlayVisualizerSize();
    startFocusedPlayCapture();
    focusedPlayVisualizerFrame = requestAnimationFrame(runFocusedPlayVisualizer);
  };
  const stopFocusedPlayVisualizer = () => {
    focusedPlayVisualizerOn = false;
    cancelAnimationFrame(focusedPlayVisualizerFrame);
    focusedPlayVisualizerFrame = 0;
    focusedPlayLevels.fill(0);
    focusedPlayPeaks.fill(0);
    focusedPlay?.removeAttribute('data-visualizer');
    syncFocusedPlayVisualizerToggle();
    document.documentElement.classList.remove('dn-focused-visualizer');
    stopFocusedPlayCapture();
  };
  const toggleFocusedPlayVisualizer = () => {
    if (focusedPlayVisualizerOn) stopFocusedPlayVisualizer();
    else startFocusedPlayVisualizer();
  };
  const finishFocusedPlayClose = () => {
    stopFocusedPlayVisualizer();
    focusedPlay.hidden = true;
    focusedPlayBackdrop.hidden = true;
    focusedPlay.removeAttribute('data-closing');
    focusedPlayBackdrop.removeAttribute('data-closing');
    const root = document.documentElement;
    // A drawer that dropped with the overlay can outlive it for a moment. The page stays full width until that drawer is gone, so the dock does not return and squeeze the page.
    const droppedDrawerMounted = root.classList.contains('dn-focused-drawer-exit') && document.getElementsByClassName('dn-side-drawer').length > 0;
    root.classList.remove('dn-focused-play-open', 'dn-focused-drawer-exit', 'dn-focused-play-settled');
    if (!droppedDrawerMounted) root.classList.remove('dn-focused-page-full');
    focusedPlayLayoutObserver.disconnect();
  };
  const dropFocusedPlay = () => {
    // Capture ends as soon as Focused Play stops being active, not after the drop animation finishes.
    stopFocusedPlayCapture();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finishFocusedPlayClose();
      return;
    }
    focusedPlay.setAttribute('data-closing', '');
    focusedPlayBackdrop.setAttribute('data-closing', '');
  };
  // The service slides the drawer out with a Web Animation, which overrides the drop's CSS animation. Its keyframes are
  // replaced with a constant so it no longer moves the drawer, and its length matches the overlay drop. It still ends and
  // removes the drawer, so the drawer leaves with the overlay.
  const holdSideDrawerOutro = drawer => {
    for (const animation of drawer.getAnimations()) {
      if (animation instanceof CSSAnimation) continue;
      animation.effect.setKeyframes([{ opacity: 1 }, { opacity: 1 }]);
      animation.effect.updateTiming({ duration: 600 });
    }
  };
  const startFocusedPlayClose = () => {
    const drawer = closeListeningRoomDrawer();
    // The open side drawer drops with the overlay instead of closing first.
    if (drawer?.isConnected) {
      document.documentElement.classList.add('dn-focused-drawer-exit');
      // The service creates its slide-out after the close click, so it is replaced on the next frame.
      requestAnimationFrame(() => holdSideDrawerOutro(drawer));
    }
    dropFocusedPlay();
  };
  const navigateFocusedPlayLink = link => ipcRenderer.send('focused-play-navigate', link.dataset.href);
  // Links carry no href, so the shell never navigates itself. The main process closes Focused Play and the page follows the click.
  const createFocusedPlayLink = () => {
    const link = document.createElement('a');
    link.className = 'dn-focused-play__link';
    link.setAttribute('role', 'link');
    link.tabIndex = 0;
    link.addEventListener('click', event => {
      if (event.isTrusted) navigateFocusedPlayLink(link);
    });
    link.addEventListener('keydown', event => {
      if (event.isTrusted && event.key === 'Enter') navigateFocusedPlayLink(link);
    });
    return link;
  };
  const setFocusedPlayName = (element, link, text, href) => {
    if (!href) {
      element.textContent = text;
      return;
    }
    link.textContent = text;
    link.dataset.href = href;
    element.replaceChildren(link);
  };
  const applyFocusedPlayFirstView = view => {
    if (focusedPlayVisualizerOn) stopFocusedPlayVisualizer();
    if (view === 'visualizer') startFocusedPlayVisualizer();
  };
  const renderFocusedPlay = state => {
    if (!focusedPlay) return;
    const track = state?.track;
    const open = state?.open === true && Boolean(track?.title);
    if (!open) {
      // The overlay stays mounted while it slides down; its animationend completes the close.
      if (!focusedPlay.hidden && !focusedPlay.hasAttribute('data-closing')) startFocusedPlayClose();
      return;
    }
    const opening = focusedPlay.hidden || focusedPlay.hasAttribute('data-closing');
    // Reopening mid-close drops the closing state. `hidden` only changes on a real transition, so an open overlay does not replay its rise.
    if (opening) {
      closeListeningRoomDrawer();
      // The first view is applied before the overlay is shown. Its content would otherwise be styled at full opacity first, and the visualizer's fade would show album art for a moment.
      // The meter sizes itself from its ResizeObserver once the overlay is visible. Track updates skip this block, so they keep whichever view the user switched to.
      applyFocusedPlayFirstView(state.view);
      // The rise sets this class when it ends. Reduced motion has no rise animation, so it is set at once.
      document.documentElement.classList.toggle('dn-focused-play-settled', window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
    focusedPlay.removeAttribute('data-closing');
    focusedPlayBackdrop.removeAttribute('data-closing');
    focusedPlay.hidden = false;
    focusedPlayBackdrop.hidden = false;
    document.documentElement.classList.remove('dn-focused-drawer-exit');
    document.documentElement.classList.add('dn-focused-play-open', 'dn-focused-page-full');
    focusedPlayLayoutObserver.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    syncFocusedPlayBottom();
    setFocusedPlayArtwork(focusedPlayArtwork, track.artwork);
    sampleFocusedPlayPalette(track.artwork);
    setFocusedPlayArtwork(focusedPlayBackdropArt, track.artwork);
    focusedPlayArtFrame.hidden = !track.artwork;
    focusedPlayArtwork.hidden = !track.artwork;
    focusedPlayBackdropArt.hidden = !track.artwork;
    focusedPlayArtwork.alt = track.album || track.title;
    focusedPlayTitle.textContent = track.title;
    setFocusedPlayName(focusedPlayArtist, focusedPlayArtistLink, track.artist, track.artistHref);
    focusedPlayArtist.hidden = !track.artist;
    setFocusedPlayName(focusedPlayAlbum, focusedPlayAlbumLink, track.album, track.albumHref);
    focusedPlayAlbum.hidden = !track.album;
  };
  window.addEventListener('resize', () => {
    if (focusedPlay && !focusedPlay.hidden) syncFocusedPlayBottom();
  });
  // The overlay ends at the Enhanced Player bar, so only the page's own scrolling needs cancelling here.
  const blockPageScroll = event => {
    if (!document.documentElement.classList.contains('dn-focused-play-open')) return;
    // The side drawer floats above the overlay and keeps its own scrolling and keyboard use.
    if (event.target.closest?.('.dn-side-drawer')) return;
    if (event.type === 'wheel') {
      event.preventDefault();
    } else if (focusedPlayScrollKeys.has(event.key) && !event.target.closest?.('input, textarea, select, button, a, [contenteditable], [role="slider"]')) {
      event.preventDefault();
    }
  };
  window.addEventListener('wheel', blockPageScroll, { capture: true, passive: false });
  window.addEventListener('keydown', blockPageScroll, true);
  ipcRenderer.on('focused-play-state', (_event, state) => renderFocusedPlay(state));
  ipcRenderer.on('primary-settings-state', (_event, state) => {
    settingsOpen = state?.open === true;
    if (backdrop) backdrop.hidden = !settingsOpen;
  });
  const markMainDrawer = () => {
    const drawer = document.getElementById('main-drawer')?.parentElement;
    if (drawer?.matches('.drawer') && !drawer.classList.contains('dn-main-drawer')) {
      drawer.classList.add('dn-main-drawer');
    }
  };
  // The service mounts its side drawer only while it is open, so its presence is the open state. The
  // class is breakpoint-free: the docked layout is chosen by a media query, so resizing needs no script.
  const markSideDrawerOpen = () => {
    const root = document.documentElement;
    const open = document.getElementsByClassName('dn-side-drawer').length > 0;
    if (root && root.classList.contains('dn-side-drawer-open') !== open) {
      root.classList.toggle('dn-side-drawer-open', open);
    }
    if (root && !open && !root.classList.contains('dn-focused-play-open')) root.classList.remove('dn-focused-page-full');
  };
  // Entering the Listening Room closes an open side drawer once. Only the entry edge closes it, so the card's own
  // Queue, Lyrics and Sound buttons can still open the drawer there. Inside the room, the drawer also closes when the
  // Enhanced Player starts to drop, which the service's scroll-up unmount triggers, so the drawer never outlives its bar.
  let listeningRoomEntered = false;
  const syncListeningRoomDrawer = () => {
    const root = document.documentElement;
    const inListeningRoom = root.hasAttribute('data-dn-listening-room');
    if (inListeningRoom !== listeningRoomEntered) {
      listeningRoomEntered = inListeningRoom;
      if (inListeningRoom) closeListeningRoomDrawer();
    } else if (inListeningRoom && root.hasAttribute('data-dn-player-dropping')) {
      closeListeningRoomDrawer();
    }
  };
  const syncShellState = () => {
    markMainDrawer();
    markSideDrawerOpen();
  };
  // While the docked drawer is open, the page's width media conditions are shifted by the drawer width, so the
  // page lays out as it would in a window that much narrower. Only conditions in the page's own stylesheets change:
  // the Desktop dock rules come from webFrame.insertCSS and are not in document.styleSheets. Selectors and
  // declarations are never touched, and the original conditions return when the drawer closes. The same shift is
  // published for the page-world matchMedia override (lib/pageWidthOverride.js), so page scripts agree with the CSS.
  // This script's own matchMedia call stays on the real window width because it runs in an isolated world.
  // The drawer docks only when the window leaves the page its 768px desktop layout beside the 28rem (448px) drawer,
  // so the CSS dock and the page shift share this one threshold. Narrower, the drawer overlays the page as before.
  const dockMinWindowWidth = 1216;
  const dockBreakpoint = window.matchMedia(`(min-width: ${dockMinWindowWidth}px)`);
  const originalMediaText = new WeakMap();
  let dockedLayout = false;
  let pageShift = 0;
  const shiftLengths = (condition, px) => condition.replace(/(\d*\.?\d+)(px|em|rem)\b/g, (length, value, unit) => {
    // Media-query em and rem resolve against the initial 16px font size, not the page's own root size.
    const delta = unit === 'px' ? px : px / 16;
    return `${Math.round((Number(value) + delta) * 1000) / 1000}${unit}`;
  });
  const shiftMediaText = (text, px) => text.replace(/\(([^()]*)\)/g, (group, condition) =>
    /\b(?:min-|max-)?width\b/.test(condition) && !condition.includes('device-')
      ? `(${shiftLengths(condition, px)})`
      : group);
  // The bottom player bar spans the whole window, so the conditions that size it keep the real width. A media rule
  // is left alone when its nested rules style the bar (the service's player-bar and dn-player__ classes, or the
  // empty stand-in) or the custom properties that size it, which keeps the bar's layout the same whether or not the
  // drawer is open.
  const playerBarPattern = /player-bar|dn-player__|data-dn-empty-player|--ms-player-|--ms-bottom-nav-offset/;
  const stylesPlayerBar = rules => {
    for (const rule of rules) {
      if (typeof rule.selectorText === 'string' && playerBarPattern.test(rule.cssText)) return true;
      if (rule.cssRules && stylesPlayerBar(rule.cssRules)) return true;
    }
    return false;
  };
  const shiftRules = (rules, px) => {
    for (const rule of rules) {
      // Media and import rules both carry a media list; style, container and supports rules do not.
      if (typeof rule.media?.mediaText === 'string') {
        if (!originalMediaText.has(rule)) originalMediaText.set(rule, rule.media.mediaText);
        const original = originalMediaText.get(rule);
        const next = px && !stylesPlayerBar(rule.cssRules ?? []) ? shiftMediaText(original, px) : original;
        if (rule.media.mediaText !== next) rule.media.mediaText = next;
      }
      const nested = rule.cssRules ?? rule.styleSheet?.cssRules;
      if (nested) shiftRules(nested, px);
    }
  };
  const applyPageShift = () => {
    for (const sheet of document.styleSheets) {
      try {
        shiftRules(sheet.cssRules, pageShift);
      } catch {
        // Sheets the page does not expose, such as cross-origin ones, cannot be shifted.
      }
    }
  };
  const measurePageShift = () => {
    const drawer = document.querySelector('.dn-side-drawer');
    const shift = dockedLayout && drawer ? Math.round(drawer.getBoundingClientRect().width) : 0;
    if (shift === pageShift) return;
    pageShift = shift;
    applyPageShift();
    document.documentElement.dataset.dnPageShift = String(shift);
    window.dispatchEvent(new Event('dn-page-shift'));
  };
  // The shift reads layout and rewrites the page's width rules, which reflows the whole page. Running it two frames
  // later lets the docked drawer paint first and keeps the document observer's callback free of layout reads.
  let pageShiftFrame = 0;
  const schedulePageShift = () => {
    if (pageShiftFrame) return;
    pageShiftFrame = requestAnimationFrame(() => {
      pageShiftFrame = requestAnimationFrame(() => {
        pageShiftFrame = 0;
        measurePageShift();
      });
    });
  };
  // Reads the docked state only when it changes or the window resizes, so ordinary DOM mutations never force layout.
  // Focused Play is a full-window view, so the page keeps its full-width layout while it is open, and until a drawer that dropped with it is gone.
  // The dock waits for the Enhanced Player bar or its stand-in to be mounted, so the page never yields width to a drawer with no bar beside it.
  const enhancedPlayerShowing = () => !!document.querySelector('[data-dn-live-player], [data-dn-empty-player]');
  const syncDockedLayout = () => {
    const root = document.documentElement;
    const docked = root.classList.contains('dn-enhanced-player') &&
      root.classList.contains('dn-side-drawer-open') && enhancedPlayerShowing() &&
      !root.classList.contains('dn-focused-page-full') && dockBreakpoint.matches;
    if (docked === dockedLayout) return;
    dockedLayout = docked;
    schedulePageShift();
  };
  window.addEventListener('resize', () => {
    syncDockedLayout();
    measurePageShift();
  });
  const hasStyle = node => node.nodeName === 'STYLE' || node.querySelector?.('style') != null;
  const onDocumentMutations = records => {
    syncShellState();
    syncDockedLayout();
    if (!pageShift) return;
    // A style can arrive inside an added subtree, or have its text replaced in place.
    for (const record of records) {
      if (record.target.nodeName === 'STYLE' || [...record.addedNodes].some(hasStyle)) {
        applyPageShift();
        return;
      }
    }
  };
  // A link's rules exist only once it loads, and load does not bubble, so it is caught in the capture phase.
  document.addEventListener('load', event => {
    if (pageShift && event.target.nodeName === 'LINK') applyPageShift();
  }, true);
  // Tagging the drawer here instead of matching it with a structural pseudo-class avoids work Chromium
  // repeats on every DOM change under the drawer, which made the album carousel's arrow paging jitter.
  new MutationObserver(onDocumentMutations).observe(document, { childList: true, subtree: true });
  syncShellState();
  window.addEventListener('DOMContentLoaded', async () => {
    // The Listening Room flag is a root attribute, which the document observer does not watch. The root exists only
    // once the page is parsing, so this observer is set up here with the docked-layout observer, not at preload time.
    new MutationObserver(syncListeningRoomDrawer).observe(document.documentElement, { attributes: true, attributeFilter: ['data-dn-listening-room', 'data-dn-player-dropping'] });
    syncListeningRoomDrawer();
    new MutationObserver(syncDockedLayout).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    syncDockedLayout();
    const backgroundPage = location.protocol === 'file:' &&
      /\/(?:launch|server-error)\.html$/.test(location.pathname);
    await webFrame.insertCSS(`
      #dn-prototype-titlebar {
        position: fixed; inset: 0 0 auto; height: 40px; z-index: 2147483647;
        display: flex; align-items: center; justify-content: center;
        background: #0b100d; color: #f5f5ee; border-bottom: 1px solid #39483d;
        box-sizing: border-box; user-select: none; -webkit-app-region: drag;
        font: 600 14px Arial, sans-serif;
      }
      #dn-prototype-titlebar button {
        display: flex; align-items: center; justify-content: center;
        height: 100%; padding: 0 16px; color: #f5f5ee; background: transparent;
        border: 0; box-sizing: border-box; cursor: pointer; -webkit-app-region: no-drag; font: inherit;
      }
      #dn-prototype-titlebar button:hover { background: #304337; }
      #dn-prototype-titlebar button[data-action="close"]:hover { background: #a93636; }
      #dn-prototype-titlebar button[hidden] { display: none; }
      #dn-prototype-titlebar svg { display: block; width: 20px; height: 20px; }
      #dn-prototype-titlebar .dn-prototype-actions {
        position: absolute; inset: 0 0 0 auto; display: flex; align-items: stretch;
      }
      html[data-theme="light"] #dn-prototype-titlebar:not(.dn-prototype-background) {
        background: #07331e;
      }
      #dn-prototype-titlebar.dn-prototype-background { background: transparent; border: 0; }
      #dn-prototype-backdrop {
        position: fixed; inset: 0; z-index: 2147483646;
        background: rgba(9, 14, 11, 0.76);
      }
      #dn-prototype-backdrop[hidden] { display: none; }
      #dn-focused-play {
        position: fixed; inset: 0 0 var(--dn-focused-bottom, 0px) 0; z-index: 55;
        display: flex; flex-direction: column; align-items: center;
        overflow: hidden; box-sizing: border-box;
        /* The art takes the height left after the fixed text lines (see the line heights below), so the overlay never scrolls. */
        --dn-focused-art: max(0px, min(calc(100vh - var(--dn-focused-bottom, 0px) - 264px), 56rem, 80vw));
        padding: calc(40px + 1rem) 2rem 1rem;
        transition: padding 400ms cubic-bezier(.2, .8, .2, 1);
        background: transparent; color: var(--color-base-content, #f5f5ee); font: 400 14px Inter, Arial, sans-serif;
      }
      #dn-focused-play[hidden], #dn-focused-play img[hidden] { display: none; }
      #dn-focused-play .dn-focused-play__content {
        position: relative; z-index: 1;
        display: flex; flex: 1; min-height: 0; flex-direction: column; align-items: center; justify-content: center; gap: 0.5rem;
        max-width: min(80vw, 44rem); text-align: center;
      }
      #dn-focused-play .dn-focused-play__art {
        display: block; flex: none; width: var(--dn-focused-art); max-width: 80vw; aspect-ratio: 1; overflow: hidden;
        border-radius: 0.25rem; box-shadow: 0 1rem 3rem rgba(0, 0, 0, 0.4); margin-bottom: 1.5rem;
        transition: width 400ms cubic-bezier(.2, .8, .2, 1);
      }
      #dn-focused-play .dn-focused-play__art[hidden] { display: none; }
      #dn-focused-play .dn-focused-play__art img { display: block; width: 100%; height: 100%; object-fit: cover; }
      #dn-focused-play .dn-focused-play__content { transition: opacity 400ms ease, visibility 400ms ease; }
      #dn-focused-play[data-visualizer] .dn-focused-play__content { opacity: 0; visibility: hidden; }
      /* The meter covers the whole overlay, so it sits behind the content's controls and under the close and toggle buttons. */
      #dn-focused-play .dn-focused-play__visualizer {
        position: absolute; inset: 0; display: block; width: 100%; height: 100%; pointer-events: none;
        opacity: 0; transition: opacity 400ms ease;
      }
      #dn-focused-play[data-visualizer] .dn-focused-play__visualizer { opacity: 1; }
      #dn-focused-play p { margin: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      #dn-focused-play .dn-focused-play__title { font-size: 1.6rem; font-weight: 1000; line-height: 2rem; }
      #dn-focused-play .dn-focused-play__artist, #dn-focused-play .dn-focused-play__album { font-size: 1.2rem; line-height: 1.75rem; opacity: .72; }
      #dn-focused-play .dn-focused-play__link { color: inherit; cursor: pointer; text-decoration: none; }
      #dn-focused-play .dn-focused-play__link:hover { text-decoration: underline; }
      #dn-focused-play .dn-focused-play__link:focus-visible { outline: 3px solid #b7f35b; outline-offset: 3px; }
      #dn-focused-play .dn-focused-play__close,
      #dn-focused-play .dn-focused-play__visualizer-toggle {
        position: absolute; top: 10px; -webkit-app-region: no-drag;
        display: flex; align-items: center; justify-content: center; width: 2rem; height: 2rem;
        padding: 0; border: 0; border-radius: 0.25rem; background: transparent; color: inherit;
        font: inherit; font-size: 1.25rem; cursor: pointer;
        opacity: .35; transition: opacity 200ms ease;
      }
      #dn-focused-play .dn-focused-play__close { left: 10px; }
      #dn-focused-play .dn-focused-play__visualizer-toggle { left: calc(10px + 2rem + 0.5rem); }
      #dn-focused-play:hover .dn-focused-play__close, #dn-focused-play .dn-focused-play__close:focus-visible,
      #dn-focused-play:hover .dn-focused-play__visualizer-toggle, #dn-focused-play .dn-focused-play__visualizer-toggle:focus-visible { opacity: 1; }

      #dn-focused-play .dn-focused-play__close:hover, #dn-focused-play .dn-focused-play__visualizer-toggle:hover { background: rgba(245, 245, 238, 0.12); }
      html[data-theme="light"] #dn-focused-play .dn-focused-play__close:hover, html[data-theme="light"] #dn-focused-play .dn-focused-play__visualizer-toggle:hover { background: rgba(0, 0, 0, 0.12); }
      #dn-focused-play .dn-focused-play__close svg, #dn-focused-play .dn-focused-play__visualizer-toggle svg { display: block; width: 1.25rem; height: 1.25rem; }
      #dn-focused-play::before {
        content: ''; position: absolute; top: 0; left: 0; right: 0; height: 40px; -webkit-app-region: drag;
      }
      @keyframes dn-focused-play-rise { from { transform: translateY(100vh); } to { transform: none; } }
      @keyframes dn-focused-play-reveal { from { clip-path: inset(100% 0 0 0); } to { clip-path: inset(0 0 0 0); } }
      #dn-focused-play:not([hidden]) { animation: dn-focused-play-rise 600ms cubic-bezier(.2, .8, .2, 1) both; }
      #dn-focused-play-backdrop:not([hidden]) { animation: dn-focused-play-reveal 600ms cubic-bezier(.2, .8, .2, 1) both; }
      @media (prefers-reduced-motion: reduce) {
        #dn-focused-play:not([hidden]), #dn-focused-play-backdrop:not([hidden]) { animation: none; }
      }
      @keyframes dn-focused-play-drop { from { transform: translateY(0); } to { transform: translateY(100vh); } }
      @keyframes dn-focused-play-hide { from { clip-path: inset(0 0 0 0); } to { clip-path: inset(100% 0 0 0); } }
      #dn-focused-play[data-closing] { animation: dn-focused-play-drop 600ms cubic-bezier(.2, .8, .2, 1) both; }
      #dn-focused-play-backdrop[data-closing] { animation: dn-focused-play-hide 600ms cubic-bezier(.2, .8, .2, 1) both; }
      #dn-focused-play-backdrop {
        position: fixed; inset: 0 0 var(--dn-focused-bottom, 0px) 0; z-index: 54;
        overflow: hidden; pointer-events: none; background: var(--color-base-100, #090e0b);
      }
      #dn-focused-play-backdrop[hidden], #dn-focused-play-backdrop img[hidden] { display: none; }
      #dn-focused-play-backdrop img {
        position: absolute; left: -20%; top: -20%; width: 140%; height: 140%; max-width: none;
        object-fit: cover; filter: blur(30px);
      }
      #dn-focused-play-backdrop::after {
        content: ''; position: absolute; inset: 0;
        background: color-mix(in srgb, var(--color-base-100, #090e0b) 55%, transparent);
      }
      /* The cream base washes the art toward grey in light mode. Extra saturation keeps the album colour, and the wider blur keeps the field smooth behind the dark text. */
      html[data-theme="light"] #dn-focused-play-backdrop img { filter: blur(40px) saturate(1.3); }
      /* The titlebar sits beneath the Focused Play backdrop and overlay, so the sliding overlay covers it. Its drag region stays active while open. */
      html.dn-focused-play-open #dn-prototype-titlebar { z-index: 53; }
      /* The service's new-version notice is a status alert with the banner-enter hook. It is hidden while the overlay is open, and it clears the 40px top bar otherwise. */
      html.dn-focused-play-open [role="status"].banner-enter { display: none !important; }
      html:not(.dn-focused-play-open) [role="status"].banner-enter { margin-top: calc(40px + 0.5rem) !important; }
      /* The service shell isolates its stacking, which traps the Enhanced Player bar beneath the overlay. Dropping that isolation only while open lets the bar's z-index compete with the overlay. */
      html.dn-focused-play-open .droppedneedle-app-shell { isolation: auto; }
      html.dn-focused-play-open { overflow: hidden !important; }
      html.dn-focused-play-open #dn-desktop-overlay-scrollbar { display: none !important; }
      @keyframes dn-focused-drawer-in { from { opacity: 0; } to { opacity: 1; } }
      /* With Focused Play open, the side drawer floats over the overlay without a panel, inset by the same 0.75rem gap
         below the titlebar, from the right edge, and above the player bar. The artwork makes room for it on the left. */
      html.dn-focused-play-open.dn-side-drawer-open .dn-side-drawer,
      html.dn-focused-play-open.dn-side-drawer-open.dn-enhanced-player .dn-side-drawer {
        z-index: 56 !important;
        top: calc(40px + 0.75rem) !important;
        translate: none !important;
        right: 0.75rem !important;
        bottom: calc(var(--dn-focused-bottom, 0px) + 0.75rem) !important;
        height: auto !important;
        box-sizing: border-box !important;
        animation: dn-focused-drawer-in 400ms cubic-bezier(.2, .8, .2, 1) both;
      }
      /* With the visualizer on, the floating card keeps the right inset the transparent drawer's content has, and its bottom edge rises by the same 2rem the transparent drawer keeps under its content, so the two line up. */
      html.dn-focused-play-open.dn-side-drawer-open.dn-focused-visualizer .dn-side-drawer {
        right: var(--dn-focused-pad) !important;
        bottom: calc(var(--dn-focused-bottom, 0px) + 0.75rem + 2rem) !important;
      }
      /* Over the artwork the drawer is widened and padded to clear the art. With the visualizer on it keeps the floating width and padding. */
      html.dn-focused-play-open.dn-side-drawer-open:not(.dn-focused-visualizer) .dn-side-drawer {
        width: calc(var(--dn-dock-width, min(28rem, 100vw)) + var(--dn-focused-pad) - 0.75rem) !important;
        padding: 0 calc(var(--dn-focused-pad) - 0.75rem) 2rem 0 !important;
      }
      /* Over the artwork the drawer has no backing. With the visualizer on it keeps its floating backing, so the sidebar reads as it does in the floating layout. */
      html.dn-focused-play-open.dn-side-drawer-open:not(.dn-focused-visualizer) .dn-side-drawer {
        background: transparent !important;
        border: 0 !important;
        box-shadow: none !important;
      }
      html.dn-focused-play-open.dn-side-drawer-open:not(.dn-focused-drawer-exit) .dn-side-drawer {
        transform: none !important;
      }
      /* On close the drawer drops with the overlay. Lifting the transform override here lets the drop move it; the service's slide-out is replaced in startFocusedPlayClose. While it drops it sits under the Enhanced Player bar (z-index 56). The art is padded clear of the drawer's column, so sharing the overlay's 55 does not show. */
      html.dn-focused-play-open.dn-side-drawer-open.dn-focused-drawer-exit .dn-side-drawer {
        z-index: 55 !important;
        animation: dn-focused-play-drop 600ms cubic-bezier(.2, .8, .2, 1) both;
      }
      html.dn-focused-play-open.dn-side-drawer-open:not(.dn-focused-visualizer) .dn-side-drawer > * {
        background: transparent !important;
        box-shadow: none !important;
      }
      html.dn-focused-play-open.dn-side-drawer-open .dn-side-drawer__scrim { display: none !important; }
      /* One gap drives the left edge, the art's gap to the drawer and the drawer's right padding. It grows with the window so the art stays smaller and airier, and only drops to the 2rem minimum on narrow windows. The art narrows to fill what the gaps leave. */
      html.dn-focused-play-open.dn-side-drawer-open {
        --dn-focused-pad: clamp(2rem, 5vw, 5rem);
      }
      /* The art keeps its centred layout through the rise, so the drawer's state does not move it. It makes room for the drawer once the rise has settled. */
      html.dn-focused-play-open.dn-side-drawer-open.dn-focused-play-settled #dn-focused-play {
        padding-left: var(--dn-focused-pad);
        padding-right: calc(var(--dn-dock-width, min(28rem, 100vw)) + 2 * var(--dn-focused-pad));
      }
      html.dn-focused-play-open.dn-side-drawer-open.dn-focused-play-settled #dn-focused-play .dn-focused-play__art {
        width: min(var(--dn-focused-art), calc(100vw - var(--dn-dock-width, min(28rem, 100vw)) - 3 * var(--dn-focused-pad)));
      }

      .dn-side-drawer {
        top: calc(40px + 0.75rem) !important;
      }
      .dn-main-drawer {
        padding-top: 40px !important;
      }
      .dn-main-drawer > .drawer-side {
        top: 40px !important;
        height: calc(100dvh - 40px) !important;
      }
      .dn-main-drawer > .drawer-side > [data-part="sidebar"] {
        height: calc(100dvh - 40px) !important;
      }
      .dn-main-drawer > .drawer-content > .droppedneedle-topbar {
        top: 40px !important;
      }
      .dn-main-drawer > .drawer-content:not(.droppedneedle-pane-mode) > .droppedneedle-main-content {
        min-height: calc(100dvh - 4rem - var(--ms-safe-top, 0px) - 40px);
      }
      @media (min-width: 1024px) {
        .dn-main-drawer > .drawer-content.droppedneedle-pane-mode {
          height: calc(100dvh - 40px) !important;
        }
        .dn-main-drawer > .drawer-content.droppedneedle-pane-mode > .droppedneedle-topbar {
          top: 0 !important;
        }
      }
      @media (min-width: ${dockMinWindowWidth}px) {
        /* Docked: the drawer is a solid column from the titlebar down to the top edge of the enhanced
           player bar, beside the page instead of over it, so the page keeps its scroll and clicks. The bar
           top is its bottom offset plus its own height; --ms-player-clearance would add the tabs height the
           static bar does not render, leaving a gap. Only the enhanced player sets dn-enhanced-player (remote
           preload), which also defines --dn-static-bar-height, so the dock follows the preference live and
           the overlay returns when it is off. One width drives the drawer, the page column and the overlay
           scrollbar, which sits at the page's edge beside the drawer. */
        html.dn-enhanced-player.dn-side-drawer-open {
          --dn-dock-width: min(28rem, 100vw - var(--dn-video-beside, 0px));
        }
        html.dn-enhanced-player.dn-side-drawer-open .dn-main-drawer > .drawer-content {
          margin-right: var(--dn-dock-width);
        }
        /* Focused Play is its own view, so the page underneath stays full width while it is open, and until the drawer that dropped with it is removed. */
        html.dn-enhanced-player.dn-side-drawer-open.dn-focused-page-full .dn-main-drawer > .drawer-content {
          margin-right: 0;
        }
        html.dn-enhanced-player.dn-side-drawer-open:not(.dn-focused-page-full) .dn-side-drawer {
          top: 40px !important;
          right: 0 !important;
          bottom: calc(var(--ms-bottom-nav-offset, 0px) + var(--dn-static-bar-height, 0px)) !important;
          width: var(--dn-dock-width) !important;
          border-top: 0 !important;
          border-bottom: 0 !important;
          border-right: 0 !important;
          border-radius: 0 !important;
          box-shadow: none !important;
        }
        html.dn-enhanced-player.dn-side-drawer-open #dn-desktop-overlay-scrollbar {
          right: calc(var(--dn-dock-width) + 3px) !important;
        }
        html.dn-enhanced-player.dn-side-drawer-open .dn-side-drawer__scrim {
          display: none;
        }
        html.dn-enhanced-player.dn-side-drawer-open body.overflow-hidden {
          overflow: visible;
        }
      }
    `);
    backdrop = document.createElement('div');
    backdrop.id = 'dn-prototype-backdrop';
    backdrop.hidden = !settingsOpen;
    document.documentElement.append(backdrop);
    const bar = document.createElement('header');
    bar.id = 'dn-prototype-titlebar';
    if (backgroundPage) bar.className = 'dn-prototype-background';
    const title = document.createElement('span');
    title.textContent = 'DroppedNeedle Desktop';
    title.hidden = backgroundPage;
    bar.append(title);
    const actions = document.createElement('div');
    actions.className = 'dn-prototype-actions';
    for (const [label, action] of [['', 'settings'], ['−', 'minimize'], ['□', 'maximize'], ['×', 'close']]) {
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.action = action;
      button.setAttribute('aria-label', action === 'settings' ? 'Open desktop settings' : action);
      button.title = action === 'settings' ? 'Open desktop settings' : action;
      if (action === 'settings') {
        button.hidden = backgroundPage;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        /*
         * Lucide SlidersHorizontal icon, ISC License, Copyright (c) 2026 Lucide Icons and Contributors.
         * Permission to use, copy, modify, and/or distribute this software for any
         * purpose with or without fee is hereby granted, provided that the above
         * copyright notice and this permission notice appear in all copies.
         * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
         * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
         * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
         * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
         * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
         * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
         * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
         */
        for (const d of [
          'M10 5H3', 'M12 19H3', 'M14 3v4', 'M16 17v4', 'M21 12h-9',
          'M21 19h-5', 'M21 5h-7', 'M8 10v4', 'M8 12H3'
        ]) {
          const path = document.createElementNS(svg.namespaceURI, 'path');
          path.setAttribute('d', d);
          svg.append(path);
        }
        button.append(svg);
      }
      button.addEventListener('click', event => {
        if (event.isTrusted) ipcRenderer.send('primary-window-action', action);
      });
      actions.append(button);
    }
    bar.append(actions);
    document.documentElement.append(bar);
    focusedPlay = document.createElement('section');
    focusedPlay.id = 'dn-focused-play';
    focusedPlay.setAttribute('aria-label', 'Focused Play');
    focusedPlay.hidden = true;
    focusedPlay.addEventListener('animationend', event => {
      if (event.target !== focusedPlay) return;
      if (focusedPlay.hasAttribute('data-closing')) finishFocusedPlayClose();
      else if (event.animationName === 'dn-focused-play-rise') document.documentElement.classList.add('dn-focused-play-settled');
    });
    focusedPlayClose = document.createElement('button');
    focusedPlayClose.type = 'button';
    focusedPlayClose.className = 'dn-focused-play__close';
    const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chevron.setAttribute('viewBox', '0 0 24 24');
    chevron.setAttribute('fill', 'none');
    chevron.setAttribute('stroke', 'currentColor');
    chevron.setAttribute('stroke-width', '2');
    chevron.setAttribute('stroke-linecap', 'round');
    chevron.setAttribute('stroke-linejoin', 'round');
    chevron.setAttribute('aria-hidden', 'true');
    const chevronPath = document.createElementNS(chevron.namespaceURI, 'path');
    chevronPath.setAttribute('d', 'm6 9 6 6 6-6');
    chevron.append(chevronPath);
    focusedPlayClose.append(chevron);
    focusedPlayClose.setAttribute('aria-label', 'Close Focused Play');
    focusedPlayClose.title = 'Close Focused Play';
    focusedPlayClose.addEventListener('click', event => {
      if (event.isTrusted) ipcRenderer.send('focused-play-close');
    });
    const focusedPlayContent = document.createElement('div');
    focusedPlayContent.className = 'dn-focused-play__content';
    focusedPlayVisualizerCanvas = document.createElement('canvas');
    focusedPlayVisualizerCanvas.className = 'dn-focused-play__visualizer';
    focusedPlayCanvasContext = focusedPlayVisualizerCanvas.getContext('2d');
    focusedPlayVisualizerToggle = document.createElement('button');
    focusedPlayVisualizerToggle.type = 'button';
    focusedPlayVisualizerToggle.className = 'dn-focused-play__visualizer-toggle';
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '2');
    icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round');
    icon.setAttribute('aria-hidden', 'true');
    focusedPlayVisualizerTogglePath = document.createElementNS(icon.namespaceURI, 'path');
    icon.append(focusedPlayVisualizerTogglePath);
    focusedPlayVisualizerToggle.append(icon);
    focusedPlayVisualizerToggle.addEventListener('click', toggleFocusedPlayVisualizer);
    syncFocusedPlayVisualizerToggle();
    focusedPlayArtFrame = document.createElement('div');
    focusedPlayArtFrame.className = 'dn-focused-play__art';
    focusedPlayArtwork = document.createElement('img');
    focusedPlayArtwork.alt = '';
    focusedPlayArtFrame.append(focusedPlayArtwork);
    new ResizeObserver(() => {
      if (focusedPlayVisualizerOn) syncFocusedPlayVisualizerSize();
    }).observe(focusedPlayVisualizerCanvas);
    focusedPlayTitle = document.createElement('p');
    focusedPlayTitle.className = 'dn-focused-play__title';
    focusedPlayArtist = document.createElement('p');
    focusedPlayArtist.className = 'dn-focused-play__artist';
    focusedPlayAlbum = document.createElement('p');
    focusedPlayAlbum.className = 'dn-focused-play__album';
    focusedPlayArtistLink = createFocusedPlayLink();
    focusedPlayAlbumLink = createFocusedPlayLink();
    focusedPlayContent.append(focusedPlayArtFrame, focusedPlayTitle, focusedPlayArtist, focusedPlayAlbum);
    focusedPlay.append(focusedPlayVisualizerCanvas, focusedPlayClose, focusedPlayVisualizerToggle, focusedPlayContent);
    focusedPlayBackdrop = document.createElement('div');
    focusedPlayBackdrop.id = 'dn-focused-play-backdrop';
    focusedPlayBackdrop.setAttribute('aria-hidden', 'true');
    focusedPlayBackdrop.hidden = true;
    focusedPlayBackdropArt = document.createElement('img');
    focusedPlayBackdropArt.alt = '';
    focusedPlayBackdrop.append(focusedPlayBackdropArt);
    document.documentElement.append(focusedPlayBackdrop);
    document.documentElement.append(focusedPlay);
    ipcRenderer.invoke('focused-play-state').then(renderFocusedPlay).catch(() => {});
  });
}
