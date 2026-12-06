// Electron setShape uses device-independent window coordinates on Windows.
export function roundedWindowShape(width, height, radius = 14) {
  width = Math.max(1, Math.floor(width));
  height = Math.max(1, Math.floor(height));
  const r = Math.max(0, Math.min(Math.floor(radius), Math.floor(width / 2), Math.floor(height / 2)));
  if (!r) return [];
  const rects = [];
  for (let y = 0; y < r; y++) {
    const dy = r - y - 0.5;
    const inset = Math.ceil(r - Math.sqrt(r * r - dy * dy));
    rects.push({ x: inset, y, width: width - 2 * inset, height: 1 });
    rects.push({ x: inset, y: height - y - 1, width: width - 2 * inset, height: 1 });
  }
  if (height > 2 * r) rects.push({ x: 0, y: r, width, height: height - 2 * r });
  return rects.filter(rect => rect.width > 0);
}

export function attachWindowAppearance(win, platform = process.platform) {
  if (platform !== 'win32') return;
  let pending;
  let lastShape;
  const apply = () => {
    if (win.isDestroyed()) return;
    const [width, height] = win.getSize();
    const square = win.isMaximized() || win.isFullScreen();
    const signature = `${width}:${height}:${square}`;
    if (signature === lastShape) return;
    lastShape = signature;
    win.setShape(square ? [] : roundedWindowShape(width, height));
  };
  const schedule = () => {
    clearTimeout(pending);
    pending = setTimeout(apply, 16);
  };
  for (const event of ['ready-to-show', 'resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore']) {
    win.on(event, schedule);
  }
  win.once('closed', () => clearTimeout(pending));
  schedule();
}
