// @ts-check

(function () {
  // @ts-ignore
  const vscode = acquireVsCodeApi();

  // --- State ---
  const PING_PONG = [0, 1, 2, 1];
  let frameIndex = 0;
  let catalogue = [];
  let state = null;
  let currentFrameUris = [];
  /** @type {{id: string, frameUris: string[]}[]} */
  let currentAccessoryUris = [];
  let idleTimer = null;
  const IDLE_TIMEOUT_MS = 3000;

  // Cached frame <img> nodes (index-addressable) so the per-keystroke frame
  // swap toggles only the two changed nodes instead of querying the DOM.
  /** @type {HTMLImageElement[]} */
  let frameNodes = [];
  /** @type {HTMLImageElement[]} */
  let accessoryNodes = [];
  let activeFrameIdx = 0;

  // --- DOM refs ---
  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const stage = $('stage');
  const catContainer = $('cat-container');
  const catNameEl = $('cat-name');
  const typeCountEl = $('type-count');
  const meowEl = $('meow');
  const confettiEl = $('confetti');
  const drawer = $('drawer');
  const drawerBtn = $('drawer-btn');
  const keysEl = $('keys');
  const hintEl = $('hint');
  const rewardEl = $('reward');
  const rewardArt = $('reward-art');
  const rewardKind = $('reward-kind');
  const rewardName = $('reward-name');
  const rewardUseBtn = $('reward-use');
  const rewardCloseBtn = $('reward-close');

  // --- Keycaps ---
  const KEY_COUNT = 10;
  const KEY_PRESS_MS = 110;
  let rewardInterval = 100;
  const keyNodes = Array.from({ length: KEY_COUNT }, () => {
    const key = document.createElement('i');
    key.className = 'key';
    keysEl.appendChild(key);
    return key;
  });
  let pressedKey = -1;
  let pressTimer = null;

  // Unlocked but not yet looked at, as "cat" or "cat/accessory" keys.
  const unseen = new Set();

  const REWARD_VISIBLE_MS = 10000;
  let rewardTimer = null;
  const CONFETTI_MS = 2000; // longest delay + duration in webview.css, rounded up
  let confettiTimer = null;
  let rewardItem = null;

  // --- Image preloading ---
  const imageCache = new Map();

  function preloadImage(uri) {
    if (imageCache.has(uri)) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = resolve;
      img.onerror = resolve;
      img.src = uri;
      imageCache.set(uri, img);
    });
  }

  async function preloadAll(frameUris, accessoryUris) {
    const uris = [...frameUris];
    for (const acs of accessoryUris) {
      uris.push(...acs.frameUris);
    }
    await Promise.all(uris.map(preloadImage));
  }

  function getActiveAccessoryId() {
    if (!state) {return null;}
    return state.activeAccessory[state.activeCat] ?? null;
  }

  // --- Rendering ---
  function renderCat() {
    catContainer.innerHTML = '';
    frameNodes = [];
    accessoryNodes = [];
    activeFrameIdx = PING_PONG[frameIndex];

    // Cat frames
    currentFrameUris.forEach((uri, i) => {
      const img = document.createElement('img');
      img.className = 'cat-frame' + (i === activeFrameIdx ? ' active' : '');
      img.src = uri;
      img.draggable = false;
      catContainer.appendChild(img);
      frameNodes[i] = img;
    });

    // Accessory frames (only the equipped one, one <img> per frame)
    const equippedId = getActiveAccessoryId();
    if (equippedId) {
      const acs = currentAccessoryUris.find((a) => a.id === equippedId);
      if (acs) {
        acs.frameUris.forEach((uri, i) => {
          const img = document.createElement('img');
          img.className =
            'accessory-frame' + (i === activeFrameIdx ? ' active' : '');
          img.src = uri;
          img.draggable = false;
          catContainer.appendChild(img);
          accessoryNodes[i] = img;
        });
      }
    }
  }

  function showFrame(index) {
    if (index !== activeFrameIdx) {
      frameNodes[activeFrameIdx]?.classList.remove('active');
      accessoryNodes[activeFrameIdx]?.classList.remove('active');
    }
    frameNodes[index]?.classList.add('active');
    accessoryNodes[index]?.classList.add('active');
    activeFrameIdx = index;
  }

  function advanceFrame() {
    frameIndex = (frameIndex + 1) % PING_PONG.length;
    showFrame(PING_PONG[frameIndex]);
    pressRandomKey();
    document.body.classList.add('typing');
    resetIdleTimer();
  }

  function resetIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
    }
    idleTimer = setTimeout(() => {
      frameIndex = 0;
      showFrame(PING_PONG[0]);
      document.body.classList.remove('typing');
    }, IDLE_TIMEOUT_MS);
  }

  // --- Deck ---
  function pressRandomKey() {
    keyNodes[pressedKey]?.classList.remove('pressed');
    // Offset of 1..KEY_COUNT-1 so the same key never presses twice in a row.
    const offset = 1 + Math.floor(Math.random() * (KEY_COUNT - 1));
    pressedKey = (Math.max(pressedKey, 0) + offset) % KEY_COUNT;
    keyNodes[pressedKey].classList.add('pressed');
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      keyNodes[pressedKey].classList.remove('pressed');
    }, KEY_PRESS_MS);
  }

  function isCollectionComplete() {
    return catalogue.every(
      (cat) =>
        state.unlockedCats.includes(cat.id) &&
        cat.accessories.every((a) => isAccessoryUnlocked(cat.id, a.id))
    );
  }

  function isAccessoryUnlocked(catId, accessoryId) {
    return !!state.unlockedAccessories[catId]?.includes(accessoryId);
  }

  function updateControls() {
    if (!state) {return;}
    typeCountEl.textContent = state.typeCount.toLocaleString();

    const complete = isCollectionComplete();
    const remaining = Math.min(
      rewardInterval,
      Math.max(0, state.nextRewardAt - state.typeCount)
    );
    const earned = complete ? rewardInterval : rewardInterval - remaining;
    keyNodes.forEach((key, i) => {
      const fill = Math.min(1, Math.max(0, (earned / rewardInterval) * KEY_COUNT - i));
      key.style.setProperty('--fill', `${Math.round(fill * 100)}%`);
    });

    const hint = complete
      ? 'everyone is here!'
      : `${remaining} ${remaining === 1 ? 'meow' : 'meows'} to a surprise`;
    hintEl.textContent = hint;
    keysEl.title = hint;
    keysEl.setAttribute('aria-valuemax', String(rewardInterval));
    keysEl.setAttribute('aria-valuenow', String(earned));
    keysEl.setAttribute('aria-valuetext', hint);
  }

  function updateName() {
    const cat = catalogue.find((c) => c.id === state?.activeCat);
    catNameEl.textContent = cat ? cat.displayName.toLowerCase() : '';
  }

  // --- Drawer ---
  function isDrawerOpen() {
    return !drawer.classList.contains('hidden');
  }

  function setDrawerOpen(open) {
    if (!open && isDrawerOpen()) {
      unseen.clear();
    }
    drawer.classList.toggle('hidden', !open);
    document.body.classList.toggle('drawer-open', open);
    drawerBtn.setAttribute('aria-expanded', String(open));
    updateUnseenDot();
    if (open) {
      renderDrawer();
    }
  }

  function updateUnseenDot() {
    drawerBtn.classList.toggle('has-new', unseen.size > 0 && !isDrawerOpen());
  }

  function renderDrawer() {
    if (!state) {return;}
    // Rebuilding drops focus and scroll; put both back afterwards.
    const focusedKey = drawer.contains(document.activeElement)
      ? /** @type {HTMLElement} */ (document.activeElement).dataset.key
      : undefined;
    const scrollTop = drawer.scrollTop;
    drawer.textContent = '';

    drawer.appendChild(buildShelf(
      'mates',
      `${state.unlockedCats.length}/${catalogue.length}`,
      catalogue.map((cat) => {
        const unlocked = state.unlockedCats.includes(cat.id);
        return buildChip({
          key: cat.id,
          name: cat.displayName,
          art: buildImage(cat.thumbUri),
          kind: 'cat',
          unlocked,
          active: state.activeCat === cat.id,
          onClick: () => vscode.postMessage({ type: 'select-cat', catId: cat.id }),
        });
      })
    ));

    const cat = catalogue.find((c) => c.id === state.activeCat);
    if (cat && cat.accessories.length > 0) {
      const equipped = getActiveAccessoryId();
      const equip = (accessoryId) =>
        vscode.postMessage({ type: 'set-accessory', catId: cat.id, accessoryId });
      const none = document.createElement('span');
      none.className = 'none-mark';

      const chips = [buildChip({
        key: `${cat.id}/`,
        name: 'None',
        art: none,
        kind: 'none',
        unlocked: true,
        active: equipped === null,
        onClick: () => equip(null),
      })];
      cat.accessories.forEach((acs) => {
        const active = equipped === acs.id;
        chips.push(buildChip({
          key: `${cat.id}/${acs.id}`,
          name: acs.displayName,
          art: buildAccessoryArt(acs),
          kind: 'accessory',
          unlocked: isAccessoryUnlocked(cat.id, acs.id),
          active,
          onClick: () => equip(active ? null : acs.id),
        }));
      });
      const owned = state.unlockedAccessories[cat.id]?.length ?? 0;
      drawer.appendChild(buildShelf('closet', `${owned}/${cat.accessories.length}`, chips));
    }

    drawer.scrollTop = scrollTop;
    if (focusedKey !== undefined) {
      /** @type {HTMLElement | undefined} */ (
        Array.from(drawer.querySelectorAll('button')).find((b) => b.dataset.key === focusedKey)
      )?.focus();
    }
  }

  function buildShelf(title, count, chips) {
    const shelf = document.createElement('div');
    shelf.className = 'shelf';
    shelf.setAttribute('role', 'group');
    shelf.setAttribute('aria-label', title);

    const head = document.createElement('div');
    head.className = 'shelf-head';
    const label = document.createElement('span');
    label.textContent = title;
    const tally = document.createElement('span');
    tally.textContent = count;
    head.append(label, tally);

    const row = document.createElement('div');
    row.className = 'chips';
    row.append(...chips);
    shelf.append(head, row);
    return shelf;
  }

  function buildChip({ key, name, art, kind, unlocked, active, onClick }) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.dataset.key = key;
    chip.className = `chip chip-${kind}` +
      (unlocked ? '' : ' locked') +
      (unlocked && unseen.has(key) ? ' has-new' : '');
    // aria-disabled rather than disabled so the tooltip and focus still work.
    chip.setAttribute('aria-disabled', String(!unlocked));
    chip.setAttribute('aria-pressed', String(active));
    chip.title = unlocked ? name : 'Locked. Keep typing!';
    chip.setAttribute('aria-label', unlocked ? name : `Locked ${kind}`);
    chip.appendChild(art);
    if (unlocked) {
      chip.addEventListener('click', onClick);
    }
    return chip;
  }

  function buildImage(uri) {
    const img = document.createElement('img');
    img.src = uri;
    img.alt = '';
    img.draggable = false;
    return img;
  }

  function buildAccessoryArt(acs) {
    if (!acs.thumbSvg) {
      return buildImage(acs.thumbUri);
    }
    const holder = document.createElement('span');
    holder.innerHTML = acs.thumbSvg;
    const svgEl = holder.querySelector('svg');
    if (svgEl) {
      svgEl.removeAttribute('width');
      svgEl.removeAttribute('height');
      zoomSvgToContent(svgEl);
    }
    return holder;
  }

  function zoomSvgToContent(svgEl) {
    // Defer until attached + laid out so getBBox returns real geometry.
    requestAnimationFrame(() => {
      try {
        const bbox = svgEl.getBBox();
        if (!bbox || bbox.width <= 0 || bbox.height <= 0) {return;}
        const pad = Math.max(bbox.width, bbox.height) * 0.12;
        const side = Math.max(bbox.width, bbox.height) + pad * 2;
        const cx = bbox.x + bbox.width / 2;
        const cy = bbox.y + bbox.height / 2;
        const vx = cx - side / 2;
        const vy = cy - side / 2;
        svgEl.setAttribute('viewBox', `${vx} ${vy} ${side} ${side}`);
      } catch {
        // Ignore; fallback is the original SVG rendering.
      }
    });
  }

  // --- Reward toast ---
  function showReward(item, catFrameUri) {
    const cat = catalogue.find((c) => c.id === item.catId);
    const acs = cat?.accessories.find((a) => a.id === item.accessoryId);
    rewardItem = item;

    rewardKind.textContent = acs ? `for ${cat.displayName}` : 'new mate!';
    rewardName.textContent = acs ? acs.displayName : item.displayName;
    rewardUseBtn.textContent = acs ? 'Wear' : 'Meet';
    rewardArt.textContent = '';
    rewardEl.classList.remove('hidden');
    rewardArt.appendChild(acs ? buildAccessoryArt(acs) : buildImage(catFrameUri));

    throwConfetti();
    startRewardTimer();
  }

  function hideReward() {
    clearTimeout(rewardTimer);
    rewardItem = null;
    rewardEl.classList.add('hidden');
  }

  function startRewardTimer() {
    clearTimeout(rewardTimer);
    if (rewardItem) {
      rewardTimer = setTimeout(hideReward, REWARD_VISIBLE_MS);
    }
  }

  function throwConfetti() {
    confettiEl.textContent = '';
    for (let i = 0; i < 18; i++) {
      const bit = document.createElement('i');
      bit.style.left = `${Math.random() * 100}%`;
      bit.style.animationDelay = `${Math.random() * 0.4}s`;
      confettiEl.appendChild(bit);
    }
    // Leftover bits would replay whenever the stage is hidden and reshown.
    clearTimeout(confettiTimer);
    confettiTimer = setTimeout(() => { confettiEl.textContent = ''; }, CONFETTI_MS);
  }

  /** Rewards earned while the view was hidden arrive only via init. */
  function markUnlockedSince(previous) {
    for (const catId of state.unlockedCats) {
      if (!previous.unlockedCats.includes(catId)) {
        unseen.add(catId);
      }
    }
    for (const [catId, ids] of Object.entries(state.unlockedAccessories)) {
      for (const id of ids) {
        if (!previous.unlockedAccessories[catId]?.includes(id)) {
          unseen.add(`${catId}/${id}`);
        }
      }
    }
  }

  // --- Event listeners ---
  drawerBtn.addEventListener('click', () => setDrawerOpen(!isDrawerOpen()));

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') {return;}
    if (rewardItem) {
      hideReward();
    } else if (isDrawerOpen()) {
      setDrawerOpen(false);
      drawerBtn.focus();
    }
  });

  catContainer.addEventListener('click', () => {
    // Restart the CSS animations even on rapid clicks.
    stage.classList.remove('petted');
    void stage.offsetWidth;
    stage.classList.add('petted');
  });
  meowEl.addEventListener('animationend', () => stage.classList.remove('petted'));

  rewardCloseBtn.addEventListener('click', hideReward);
  rewardUseBtn.addEventListener('click', () => {
    if (!rewardItem) {return;}
    const { catId, accessoryId } = rewardItem;
    vscode.postMessage({ type: 'select-cat', catId });
    if (accessoryId) {
      vscode.postMessage({ type: 'set-accessory', catId, accessoryId });
    }
    unseen.delete(accessoryId ? `${catId}/${accessoryId}` : catId);
    updateUnseenDot();
    hideReward();
  });
  // Don't let the toast vanish from under the pointer or keyboard focus.
  for (const type of ['pointerenter', 'focusin']) {
    rewardEl.addEventListener(type, () => clearTimeout(rewardTimer));
  }
  for (const type of ['pointerleave', 'focusout']) {
    rewardEl.addEventListener(type, startRewardTimer);
  }

  // --- Message handling ---
  window.addEventListener('message', (event) => {
    const message = event.data;

    switch (message.type) {
      case 'init': {
        const previous = state;
        catalogue = message.catalogue;
        state = message.state;
        rewardInterval = message.rewardInterval;
        if (previous) {
          markUnlockedSince(previous);
        }
        if (!state.activeAccessory) {state.activeAccessory = {};}
        currentFrameUris = message.frameUris;
        currentAccessoryUris = message.accessoryUris;
        frameIndex = 0;

        preloadAll(currentFrameUris, currentAccessoryUris).then(() => {
          renderCat();
        });
        updateControls();
        updateName();
        updateUnseenDot();
        if (isDrawerOpen()) {
          renderDrawer();
        }
        break;
      }

      case 'advance-frame': {
        advanceFrame();
        break;
      }

      case 'update-type-count': {
        if (state) {
          state.typeCount = message.typeCount;
        }
        updateControls();
        break;
      }

      case 'gacha-result': {
        const item = message.item;
        if (state) {
          state.typeCount = message.typeCount;
          state.nextRewardAt = message.nextRewardAt;
          unseen.add(item.accessoryId ? `${item.catId}/${item.accessoryId}` : item.catId);
          if (item.itemType === 'cat') {
            state.unlockedCats.push(item.catId);
          } else if (item.accessoryId) {
            if (!state.unlockedAccessories[item.catId]) {
              state.unlockedAccessories[item.catId] = [];
            }
            state.unlockedAccessories[item.catId].push(item.accessoryId);
          }
        }

        showReward(item, message.catFrameUri);
        updateUnseenDot();
        if (isDrawerOpen()) {
          renderDrawer();
        }
        updateControls();
        break;
      }

      case 'switch-cat': {
        if (state) {
          state.activeCat = message.catId;
          state.activeAccessory[message.catId] = message.activeAccessory ?? null;
        }
        currentFrameUris = message.frameUris;
        currentAccessoryUris = message.accessoryUris;
        frameIndex = 0;

        preloadAll(currentFrameUris, currentAccessoryUris).then(() => {
          renderCat();
        });

        updateName();
        if (isDrawerOpen()) {
          renderDrawer();
        }
        break;
      }
    }
  });

  vscode.postMessage({ type: 'webview-ready' });
})();
