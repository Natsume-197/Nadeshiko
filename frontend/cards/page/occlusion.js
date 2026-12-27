/* The masks over a picture, as Anki 26.11 draws them (image-occlusion/review.ts and its shapes), https://github.com/ankitects/anki
   Copyright: Ankitects Pty Ltd and contributors. AGPL-3.0-or-later: https://www.gnu.org/licenses/agpl-3.0.txt
   Changed by Nadeshiko on 2026-12-23: only what a review needs, and the picture stays hidden until its masks are on it. */
(() => {
  const SHAPES = ['rect', 'ellipse', 'polygon', 'text'];
  const INACTIVE = '#ffeba2';
  /** The most a phone's browser gives a canvas. */
  const MAX_PIXELS = 4096 * 4096;
  const TEXT = { font: 'Arial', background: '#ffffff', padding: 5, size: 40 };

  const number = (value, otherwise = 0) =>
    Number.isFinite(Number.parseFloat(value)) ? Number.parseFloat(value) : otherwise;

  /** What the card says of its shapes, all of it in parts of the picture. */
  const shapesIn = (selector) =>
    [...document.querySelectorAll(`div${selector}`)]
      .filter(({ dataset }) => SHAPES.includes(dataset.shape))
      .map(({ dataset }) => ({
        shape: dataset.shape,
        ordinal: Number.parseInt(dataset.ordinal, 10),
        occludeInactive: dataset.occludeinactive === '1',
        fill: dataset.fill,
        left: number(dataset.left),
        top: number(dataset.top),
        angle: ((number(dataset.angle) % 10_000) / 10_000) * 360,
        width: number(dataset.width),
        height: number(dataset.height),
        rx: number(dataset.rx),
        ry: number(dataset.ry),
        points: (dataset.points || '0,0').split(' ').map((point) => point.split(',').map((part) => number(part))),
        text: dataset.text ?? '',
        scale: number(dataset.scale, 1),
        fontSize: number(dataset.fontSize),
      }));

  function paint(context, canvas, shape, color, { width: strokeWidth, color: strokeColor }) {
    const across = (part) => Math.round(part * canvas.width);
    const down = (part) => Math.round(part * canvas.height);
    const left = across(shape.left);
    const top = down(shape.top);
    context.save();
    context.translate(left, top);
    if (shape.shape !== 'polygon') context.rotate((shape.angle * Math.PI) / 180);
    context.fillStyle = color;
    context.strokeStyle = strokeColor;
    context.lineWidth = strokeWidth;
    if (shape.shape === 'text') write(context, shape, shape.fontSize ? shape.fontSize * canvas.height : TEXT.size);
    else {
      context.beginPath();
      if (shape.shape === 'rect') context.rect(0, 0, across(shape.width), down(shape.height));
      else if (shape.shape === 'ellipse') {
        const [rx, ry] = [across(shape.rx), down(shape.ry)];
        context.ellipse(rx, ry, rx, ry, 0, 0, Math.PI * 2);
      } else {
        const points = shape.points.map(([x, y]) => [across(x), down(y)]);
        const [x0, y0] = [0, 1].map((axis) => Math.min(...points.map((point) => point[axis])));
        for (const [x, y] of points) context.lineTo(x - x0, y - y0);
      }
      context.closePath();
      context.fill();
      if (strokeWidth) context.stroke();
    }
    context.restore();
  }

  function write(context, { text, scale, fill }, size) {
    context.font = `${size}px ${TEXT.font}`;
    context.textBaseline = 'top';
    context.scale(scale, scale);
    const lines = text.split('\n');
    const { actualBoundingBoxAscent, actualBoundingBoxDescent } = context.measureText('M');
    const height = 1.5 * (actualBoundingBoxAscent + actualBoundingBoxDescent);
    const width = Math.max(...lines.map((line) => context.measureText(line).width));
    context.fillStyle = TEXT.background;
    context.fillRect(0, 0, width + TEXT.padding, height * lines.length + TEXT.padding);
    context.fillStyle = fill ?? '#000000';
    for (const [index, line] of lines.entries()) context.fillText(line, 0, index * height);
  }

  /** The colours, which a note type can change with variables. */
  function propertiesOf(canvas) {
    const style = getComputedStyle(canvas);
    const color = (name, otherwise) => style.getPropertyValue(name) || otherwise;
    const border = (name, otherwise) => {
      const [width, own] = style.getPropertyValue(name).split(' ').filter(Boolean);
      return { width: number(width, 1), color: own || otherwise };
    };
    return {
      activeShapeColor: color('--active-shape-color', '#ff8e8e'),
      inActiveShapeColor: color('--inactive-shape-color', INACTIVE),
      highlightShapeColor: color('--highlight-shape-color', '#ff8e8e00'),
      activeBorder: border('--active-shape-border', '#212121'),
      inActiveBorder: border('--inactive-shape-border', '#212121'),
      highlightShapeBorder: border('--highlight-shape-border', '#ff8e8e'),
    };
  }

  /** Whether the reader has taken the masks off, which leaves the texts. */
  let bare = false;

  function drawAll(canvas, { onWillDrawShapes, onDidDrawShapes } = {}) {
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    const wanted = (selector) => shapesIn(selector).filter(({ shape }) => !bare || shape === 'text');
    const given = {
      activeShapes: wanted('.cloze'),
      inactiveShapes: wanted('.cloze-inactive'),
      highlightShapes: wanted('.cloze-highlight'),
      properties: propertiesOf(canvas),
    };
    const all = onWillDrawShapes?.(given, context) || given;
    const { properties: look } = all;
    for (const shape of all.activeShapes) paint(context, canvas, shape, look.activeShapeColor, look.activeBorder);
    for (const shape of all.inactiveShapes) {
      if (shape.occludeInactive)
        paint(context, canvas, shape, shape.fill ?? look.inActiveShapeColor, look.inActiveBorder);
    }
    for (const shape of all.highlightShapes)
      paint(context, canvas, shape, look.highlightShapeColor, look.highlightShapeBorder);
    onDidDrawShapes?.(all, context);
  }

  let toggle = () => {};

  async function setup(options) {
    const container = document.getElementById('image-occlusion-container');
    const canvas = document.getElementById('image-occlusion-canvas');
    const picture = container?.querySelector('img');
    if (!canvas || !picture) return;
    bare = false;
    // Without its masks it gives the answer away.
    picture.style.visibility = 'hidden';
    if (!picture.complete) {
      await new Promise((resolve) => {
        picture.addEventListener('load', resolve);
        picture.addEventListener('error', resolve);
      });
    }
    const { naturalWidth: width, naturalHeight: height } = picture;
    if (width && height) {
      container.style.aspectRatio = `${width / height}`;
      const sharpest = Math.min(canvas.clientWidth / width, canvas.clientHeight / height) * devicePixelRatio;
      const scale = Math.min(sharpest, Math.sqrt(MAX_PIXELS / (width * height)));
      canvas.width = Math.floor(width * scale);
      canvas.height = Math.floor(height * scale);
      drawAll(canvas, options);
    }
    picture.style.visibility = '';

    const button = document.getElementById('toggle');
    toggle = () => {
      bare = !bare;
      drawAll(canvas, options);
    };
    if (!button) return;
    if (document.querySelector('[data-occludeinactive="1"]')) button.onclick = toggle;
    else button.style.display = 'none';
  }

  addEventListener('keydown', ({ key }) => {
    const button = document.getElementById('toggle');
    if (key === 'M' && button && button.style.display !== 'none') toggle();
  });

  window.anki = { imageOcclusion: { setup }, setupImageCloze: setup };
})();
