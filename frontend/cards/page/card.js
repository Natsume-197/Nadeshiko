// The page that draws a community card template. It gives the template what Anki gives it, and carries what happens on
// the card to the site around it. It has no origin of its own (`sandbox="allow-scripts"`), so whatever a template
// tries, there is no session, cookie or storage to reach: only these messages.
(() => {
  const site = window.parent;
  const send = (message) => site.postMessage({ nadeshikoCard: true, ...message }, '*');

  // ── What a page without an origin lacks ──────────────────────────────────────────────────────────────────────

  // Templates keep their choices in the browser's two storages. This one stands for both and lasts as long as the page;
  // the site remembers a copy and hands it back the next time.
  const STORAGE_LIMIT = 64_000;
  const remembered = new Map();
  let saving = 0;
  function remember() {
    clearTimeout(saving);
    saving = setTimeout(() => {
      const entries = [...remembered];
      if (JSON.stringify(entries).length <= STORAGE_LIMIT) send({ type: 'storage', entries });
    }, 300);
  }
  const storage = {
    get length() {
      return remembered.size;
    },
    key: (index) => [...remembered.keys()][index] ?? null,
    getItem: (key) => remembered.get(String(key)) ?? null,
    setItem(key, value) {
      remembered.set(String(key), String(value));
      remember();
    },
    removeItem(key) {
      if (remembered.delete(String(key))) remember();
    },
    clear() {
      remembered.clear();
      remember();
    },
  };
  Object.defineProperty(window, 'localStorage', { value: storage });
  Object.defineProperty(window, 'sessionStorage', { value: storage });

  // It may only start a worker from a text it holds. For a module, that text loads the real one, and keeps what it is
  // told in the meantime.
  const moduleStarter = (url) => `
    const early = [];
    const keep = (event) => early.push(event);
    addEventListener('message', keep);
    import(${url}).then(() => {
      removeEventListener('message', keep);
      for (const { data, ports } of early) dispatchEvent(new MessageEvent('message', { data, ports }));
    });`;
  const BrowserWorker = window.Worker;
  window.Worker = function Worker(address, options = {}) {
    const url = JSON.stringify(new URL(address, document.baseURI).href);
    const code = options.type === 'module' ? moduleStarter(url) : `importScripts(${url});`;
    return new BrowserWorker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), {
      name: options.name,
    });
  };

  // Scripts run here once the page is up, when these would wipe it. Some old designs count on writing where they are.
  document.write = document.writeln = (...texts) =>
    document.currentScript?.insertAdjacentHTML('beforebegin', texts.join(''));
  document.open = document.close = () => {};

  // ── What Anki gives a card ───────────────────────────────────────────────────────────────────────────────────

  window.ankiPlatform = 'desktop';
  window.onUpdateHook = [];
  window.onShownHook = [];
  // Of all the commands Anki takes, only the sound buttons and "show the answer" mean something here.
  window.bridgeCommand = window.pycmd = (command) => {
    const sound = /^play:([qa]):(\d+)$/.exec(command);
    if (sound) send({ type: 'play', side: sound[1], index: Number(sound[2]) });
    else if (command === 'ans') send({ type: 'tap' });
    return false;
  };

  const STYLES_MS = 500;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const settled = (node) =>
    new Promise((resolve) => {
      node.addEventListener('load', resolve);
      node.addEventListener('error', resolve);
    });

  /** Scripts that arrive as text do not run: each one is put in again, in order, waiting for those that load. */
  async function runScripts(card) {
    for (const old of [...card.querySelectorAll('script')]) {
      const script = document.createElement('script');
      for (const { name, value } of old.attributes) script.setAttribute(name, value);
      script.append(old.textContent);
      const loaded = script.src ? settled(script) : null;
      old.replaceWith(script);
      await loaded;
    }
  }

  const runHooks = (hooks) => Promise.allSettled(hooks.map(async (hook) => hook()));

  const picturesIn = (card) =>
    Promise.all([...card.querySelectorAll('img')].filter((picture) => !picture.complete).map(settled));

  /** What Anki does with `scrollIntoView`, which here would move the page around this one too. */
  function scrollToAnswer() {
    const answer = document.getElementById('answer');
    const top = (node) => (node === document.documentElement ? 0 : node.getBoundingClientRect().top);
    for (let box = answer?.parentElement; box; box = box.parentElement) box.scrollTop += top(answer) - top(box);
  }

  /** Fills the card while it cannot be seen, as Anki does, and shows it once its styles are in. */
  async function draw(html, bodyClass, back) {
    const card = document.getElementById('qa');
    if (!card) return;
    window.onUpdateHook.length = 0;
    window.onShownHook.length = 0;
    card.style.opacity = '0';
    card.innerHTML = html;
    document.body.className = bodyClass;
    const styles = [...card.querySelectorAll('link[rel="stylesheet"]')].map(settled);
    await runScripts(card);
    await Promise.race([Promise.all(styles), wait(STYLES_MS)]);
    await runHooks(window.onUpdateHook);
    card.style.opacity = '1';
    if (back) void picturesIn(card).then(scrollToAnswer);
    else window.scrollTo(0, 0);
    await runHooks(window.onShownHook);
  }

  /** The keys of a review: the template keeps every other one. The site says which they are where the reader can change
   *  them. */
  const KEYS = [' ', 'enter', 'escape', 'arrowleft', 'arrowright', '1', '2', '3', '4', 'u', 'r', '?'];

  // ── The conversation with the site ───────────────────────────────────────────────────────────────────────────

  const MIN_HEIGHT = 24;
  const TRIES = 120;
  /** What the site calls this page. */
  let name;
  let current = 0;
  let revealed = false;
  let siteKeys = KEYS;
  /** The reader does not want to answer by dragging. */
  let isStill = false;
  /** They want to with the mouse, which does not count in the other. */
  let withMouse = false;
  let queue = Promise.resolve();

  /** Not always the room it has: see `imitatedPhone.ts` in the site. A page can begin before it has any, and nothing says
   *  when it comes. */
  function tellSize() {
    if (innerWidth > 0) send({ type: 'size', width: innerWidth });
    else requestAnimationFrame(tellSize);
  }

  /** The last one that was drawn by a community template, until it gives up. */
  let drawnTurn = null;
  // One may give up after it was drawn: when its files do not load, it wipes the page to say so. Ours goes in its place.
  const giveUps = new MutationObserver(() => {
    if (drawnTurn === null || document.getElementById('qa')) return;
    send({ type: 'failed', turn: drawnTurn });
    drawnTurn = null;
  });

  /** Says when the card is drawn. A template may finish by itself after the card is in, or give up and wipe the page. */
  function report(turn, isOwn, tries = 0) {
    // The site has gone on to another one: this only tells it that the page is alive.
    if (turn !== current) return send({ type: 'shown', turn });
    const card = document.getElementById('qa');
    if (!card) send({ type: 'failed', turn });
    else if (isOwn || card.getBoundingClientRect().height >= MIN_HEIGHT) {
      scenery = overTheMiddle();
      send({ type: 'shown', turn });
      if (!isOwn) {
        drawnTurn = turn;
        giveUps.observe(document.body, { childList: true });
      }
      tellSize();
    } else if (tries < TRIES) requestAnimationFrame(() => report(turn, isOwn, tries + 1));
  }

  function show({ turn, html, bodyClass, night, phone, back, isOwn, keys = KEYS, still = false, mouse = false }) {
    current = turn;
    drawnTurn = null;
    revealed = back;
    siteKeys = keys;
    isStill = still;
    withMouse = mouse;
    scenery = null;
    letGo();
    const root = document.documentElement;
    root.classList.toggle('night-mode', night);
    root.classList.toggle('mobile', phone);
    root.dataset.bsTheme = night ? 'dark' : 'light';
    queue = queue
      .then(() => draw(html, bodyClass, back))
      .then(
        () => report(turn, isOwn),
        () => send({ type: 'failed', turn }),
      );
  }

  // Pictures of the cards that come next. The ones the site loads are of no use here: each page has its own cache.
  const pictures = new Map();
  const receive = {
    show,
    here: () => send({ type: 'here' }),
    storage({ entries, name: given }) {
      name = given;
      for (const [key, value] of entries) remembered.set(String(key), String(value));
    },
    pictures({ urls }) {
      for (const url of pictures.keys()) if (!urls.includes(url)) pictures.delete(url);
      for (const url of urls) {
        if (pictures.has(url)) continue;
        const picture = new Image();
        picture.src = url;
        pictures.set(url, picture);
      }
    },
  };
  addEventListener('message', (event) => {
    if (event.source === site && Object.hasOwn(receive, event.data?.type)) receive[event.data.type](event.data);
  });
  addEventListener('resize', tellSize);
  addEventListener('DOMContentLoaded', () => {
    tellSize();
    send({ type: 'ready' });
  });
  // A card can take the page somewhere else. One that the browser keeps to come back to has not gone.
  addEventListener('pagehide', ({ persisted }) => persisted || send({ type: 'left', name }));

  const PRESSABLE =
    'a, button, input, select, textarea, label, summary, audio, video, [onclick], [role="button"], .tappable';
  const inPath = (event, selector) =>
    event.composedPath().find((node) => node instanceof Element && node.matches(selector)) ?? null;

  const selecting = () => getSelection()?.isCollapsed === false;

  // The site hears nothing of what is done in here, and a card nobody touches may be answered by its clock.
  const TELL_MS = 500;
  let toldAt = -TELL_MS;
  for (const type of ['pointerdown', 'touchmove', 'wheel', 'keydown'])
    addEventListener(
      type,
      () => {
        if (performance.now() - toldAt < TELL_MS) return;
        toldAt = performance.now();
        send({ type: 'touch' });
      },
      { capture: true, passive: true },
    );

  // A tap or a swipe is read from the finger itself. The click a browser may send after it would land on whatever the
  // card shows by then.
  let echoUntil = 0;
  addEventListener(
    'click',
    (event) => {
      if (performance.now() > echoUntil) return;
      echoUntil = 0;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  const touched = () => {
    echoUntil = performance.now() + 400;
  };

  addEventListener('click', (event) => {
    const link = inPath(event, 'a[href]');
    if (link) {
      const url = new URL(link.href, document.baseURI);
      if (url.href.split('#')[0] === document.baseURI.split('#')[0]) return;
      const skip = event.defaultPrevented;
      event.preventDefault();
      if (skip) return;
      if (/^https?:$/.test(url.protocol)) send({ type: 'link', url: url.href });
      // Old designs do things with a link. Of the browsers, only Safari follows one in a page without an origin.
      else if (url.protocol === 'javascript:') new Function(decodeURIComponent(url.href.slice(11)))();
    } else if (!event.defaultPrevented && !inPath(event, PRESSABLE) && !selecting()) send({ type: 'tap' });
  });

  const overTheMiddle = () =>
    document
      .elementsFromPoint(innerWidth / 2, innerHeight / 2)
      .filter((node) => getComputedStyle(node).position === 'fixed');
  /** What was there when the card came up, such as a picture behind it. Null until it is up. */
  let scenery = null;
  /** A window the template has opened over the card, such as its settings: the keys are for that. */
  const windowOpen = () => scenery !== null && overTheMiddle().some((node) => !scenery.includes(node));
  addEventListener(
    'keydown',
    (event) => {
      const { key, ctrlKey, metaKey, altKey, shiftKey, repeat } = event;
      const control = ctrlKey || metaKey;
      const wanted = control
        ? key.toLowerCase() === 'z'
        : siteKeys.includes(key.toLowerCase()) && !altKey && !(shiftKey && key.startsWith('Arrow'));
      if (!wanted || inPath(event, 'input, textarea, select, [contenteditable]')) return;
      // Space and Enter press whatever has the focus.
      if ((key === ' ' || key === 'Enter') && inPath(event, 'a[href], button, summary, [role="button"]')) return;
      if (windowOpen()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      send({ type: 'key', key, ctrlKey, metaKey, altKey, shiftKey, repeat });
    },
    true,
  );

  // Swiping answers, as on our own card. The card slides inside its frame, which never moves.
  const DRAG_START_PX = 12;
  const ANSWER_PX = 90;
  const LONG_PRESS_MS = 500;
  let finger = null;
  const scrollsSideways = (event) =>
    event
      .composedPath()
      .some(
        (node) =>
          node instanceof Element &&
          node.scrollWidth > node.clientWidth + 1 &&
          /auto|scroll/.test(getComputedStyle(node).overflowX),
      );
  function slide(dx) {
    document.body.style.transform = dx ? `translateX(${dx}px) rotate(${dx / 40}deg)` : '';
    document.documentElement.style.overflow = dx ? 'hidden' : '';
    document.documentElement.style.userSelect = dx ? 'none' : '';
  }
  function letGo() {
    if (finger?.dragging) {
      slide(0);
      send({ type: 'swipe', side: null });
    }
    finger = null;
  }
  addEventListener('pointerdown', (event) => {
    letGo();
    const mouse = event.pointerType === 'mouse';
    // Without a drag, a mouse only clicks and selects text, which the browser does.
    if (!event.isPrimary || (mouse && (event.button !== 0 || !withMouse))) return;
    const { pointerId, clientX, clientY, timeStamp } = event;
    const still = !revealed || (!mouse && isStill) || scrollsSideways(event);
    finger = { id: pointerId, x: clientX, y: clientY, at: timeStamp, still, mouse, dragging: false, side: null };
  });
  addEventListener('pointermove', (event) => {
    if (event.pointerId !== finger?.id) return;
    // The button was let go outside the frame.
    if (finger.mouse && event.buttons === 0) return letGo();
    const dx = event.clientX - finger.x;
    if (!finger.dragging) {
      const dy = event.clientY - finger.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_START_PX) return;
      if (finger.still || Math.abs(dy) > Math.abs(dx)) {
        finger = null;
        return;
      }
      finger.dragging = true;
      if (finger.mouse) {
        // It would go on selecting text, and stop telling of itself outside the frame.
        getSelection()?.removeAllRanges();
        document.documentElement.setPointerCapture(event.pointerId);
      }
    }
    slide(dx);
    const side = Math.abs(dx) < ANSWER_PX ? null : dx > 0 ? 'right' : 'left';
    if (side !== finger.side) {
      finger.side = side;
      send({ type: 'swipe', side });
    }
  });
  // Within a box of the card that scrolls, the page's `touch-action` does not count and the browser would take the finger.
  addEventListener('touchmove', (event) => finger?.dragging && event.cancelable && event.preventDefault(), {
    passive: false,
  });
  addEventListener('pointerup', (event) => {
    if (event.pointerId !== finger?.id) return;
    const { dragging, side, at, mouse } = finger;
    letGo();
    if (dragging) {
      touched();
      if (side) send({ type: 'answer', side });
    } else if (!mouse && event.timeStamp - at < LONG_PRESS_MS && !inPath(event, PRESSABLE) && !selecting()) {
      touched();
      send({ type: 'tap' });
    }
  });
  addEventListener('pointercancel', letGo);
  // A mouse would take a picture or a link with it, and leave the card behind.
  addEventListener('dragstart', (event) => finger?.mouse && !finger.still && event.preventDefault());
  addEventListener('selectstart', (event) => finger?.dragging && event.preventDefault());
})();
