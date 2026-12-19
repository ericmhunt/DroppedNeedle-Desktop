const baseCanvas = document.getElementById('corner-flair-base');
const overlayCanvas = document.getElementById('corner-flair-overlay');
const launchContent = document.querySelector('.center-container');

if (baseCanvas && overlayCanvas) {
  const bayerThresholds = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
    .map(value => (value + 0.5) / 16);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const highContrast = window.matchMedia(
    '(prefers-contrast: more), (forced-colors: active)'
  );
  let pulseAnimation = null;
  let resizeFrame = 0;
  let scrollResumeTimer = 0;
  let isScrolling = false;

  function drawHalftone(context, width, height, spacing, regions, scale) {
    context.beginPath();

    for (const region of regions) {
      const radiusX = region.radiusX * scale;
      const radiusY = region.radiusY * scale;
      if (radiusX <= 0 || radiusY <= 0) continue;

      const left = Math.max(0, region.x - radiusX);
      const right = Math.min(width, region.x + radiusX);
      const top = Math.max(0, region.y - radiusY);
      const bottom = Math.min(height, region.y + radiusY);
      const startX = Math.max(
        spacing / 2,
        Math.floor((region.x - radiusX) / spacing) * spacing + spacing / 2
      );
      const startY = Math.max(
        spacing / 2,
        Math.floor((region.y - radiusY) / spacing) * spacing + spacing / 2
      );

      for (let y = startY; y < bottom; y += spacing) {
        for (let x = startX; x < right; x += spacing) {
          if (x < left) continue;

          const normalizedX = (x - region.x) / radiusX;
          const normalizedY = (y - region.y) / radiusY;
          const distance = Math.sqrt(normalizedX ** 2 + normalizedY ** 2);
          if (distance >= 1) continue;

          const intensity = Math.pow(1 - distance, 1.15);
          const thresholdIndex =
            ((Math.round(y / spacing) & 3) << 2) + (Math.round(x / spacing) & 3);
          if (intensity < 0.3 && intensity < bayerThresholds[thresholdIndex] * 0.42) {
            continue;
          }

          const dotRadius = Math.max(0.7, intensity * spacing * 0.56);
          context.moveTo(x + dotRadius, y);
          context.arc(x, y, dotRadius, 0, Math.PI * 2);
        }
      }
    }

    context.fill();
  }

  function drawCanvas(canvas, width, height, pixelRatio, color, spacing, regions, scale) {
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const context = canvas.getContext('2d');
    if (!context) return false;

    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = color;
    drawHalftone(context, width, height, spacing, regions, scale);
    return true;
  }

  function drawCornerFlair() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    if (!width || !height) return;

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const spacing = width < 640 ? 7 : 9;
    const color = getComputedStyle(document.documentElement)
      .getPropertyValue('--dn-frit')
      .trim() || '#b8ef64';
    const regions = [
      {
        x: 0,
        y: height,
        radiusX: width * 0.48,
        radiusY: width <= 640 ? 78 : 140
      },
      {
        x: width,
        y: height,
        radiusX: Math.min(width * 0.38, 560),
        radiusY: 220
      }
    ];

    const rendered = drawCanvas(
      baseCanvas,
      width,
      height,
      pixelRatio,
      color,
      spacing,
      regions,
      1
    );
    drawCanvas(
      overlayCanvas,
      width,
      height,
      pixelRatio,
      color,
      spacing,
      regions,
      0.86
    );

    if (!rendered) {
      baseCanvas.hidden = true;
      overlayCanvas.hidden = true;
    }
  }

  function updatePulseAnimation() {
    if (reducedMotion.matches || highContrast.matches) {
      pulseAnimation?.cancel();
      pulseAnimation = null;
      baseCanvas.style.opacity = '1';
      return;
    }

    if (!pulseAnimation && typeof baseCanvas.animate === 'function') {
      pulseAnimation = baseCanvas.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        {
          duration: 7000,
          easing: 'ease-in-out',
          direction: 'alternate',
          iterations: Infinity,
          delay: 1500
        }
      );
    }

    if (!pulseAnimation) return;
    if (document.hidden || isScrolling) pulseAnimation.pause();
    else pulseAnimation.play();
  }

  function scheduleRedraw() {
    if (resizeFrame) return;
    resizeFrame = window.requestAnimationFrame(() => {
      resizeFrame = 0;
      drawCornerFlair();
    });
  }

  function pausePulseDuringScroll() {
    isScrolling = true;
    pulseAnimation?.pause();
    window.clearTimeout(scrollResumeTimer);
    scrollResumeTimer = window.setTimeout(() => {
      isScrolling = false;
      updatePulseAnimation();
    }, 200);
  }

  drawCornerFlair();
  updatePulseAnimation();
  const themeObserver = new MutationObserver(scheduleRedraw);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.addEventListener('resize', scheduleRedraw, { passive: true });
  document.addEventListener('visibilitychange', updatePulseAnimation);
  reducedMotion.addEventListener('change', updatePulseAnimation);
  highContrast.addEventListener('change', updatePulseAnimation);
  launchContent?.addEventListener('scroll', pausePulseDuringScroll, { passive: true });

  window.addEventListener('pagehide', () => {
    themeObserver.disconnect();
    if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
    window.clearTimeout(scrollResumeTimer);
    pulseAnimation?.cancel();
  }, { once: true });
}
