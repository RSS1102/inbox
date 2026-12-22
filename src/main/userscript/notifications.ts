// @env node
// Refined Notifications runtime ported from https://github.com/antfu/refined-github-userscript (MIT License © 2022-PRESENT Anthony Fu)

export const NOTIFICATIONS_RUNTIME_SOURCE = String.raw`
  function createNotificationsFeature(isLightboxOpen) {
    const STORAGE_KEY = 'refined-github-notifications';
    const DETAILS_CACHE_KEY = 'refined-github-notifications:details-cache';
    const GITHUB_TOKEN_STORAGE_KEY = 'github_token';
    const DETAILS_CACHE_TIMEOUT = 1000 * 60 * 60 * 6;
    const STALE_NOTIFICATION_TIMEOUT = 1000 * 60 * 60 * 24 * 2;

    const REACTIONS_MAP = {
      '+1': '👍',
      '-1': '👎',
      'laugh': '😄',
      'hooray': '🎉',
      'confused': '😕',
      'heart': '❤️',
      'rocket': '🚀',
      'eyes': '👀',
    };

    function isNotificationPage(url) {
      return url.origin === 'https://github.com'
        && (url.pathname === '/notifications' || url.pathname.startsWith('/notifications/'));
    }

    function isArchivePage(url) {
      return url.pathname === '/notifications/beta/archive';
    }

    function isInboxView(search) {
      const query = new URLSearchParams(search).get('query');
      if (!query)
        return true;
      const conditions = query.split(' ');
      return !conditions.includes('is:done') && !conditions.includes('is:saved');
    }

    function stripUrlFragmentAndQuery(url) {
      return url.replace(/[#?].*$/, '');
    }

    function getExternalLinkTarget(href) {
      if (!href || href.startsWith('https://github.com/notifications'))
        return undefined;
      return href.replace('https://github.com', '').replace(/[\\/?#-]/g, '_');
    }

    function isBotAppHref(href) {
      return href.startsWith('/apps/') || href.startsWith('https://github.com/apps/');
    }

    function toGitHubApiUrl(urlBare) {
      const apiUrl = urlBare
        .replace('https://github.com', 'https://api.github.com/repos')
        .replace('/pull/', '/pulls/');
      if (!apiUrl.includes('/issues/') && !apiUrl.includes('/pulls/'))
        return undefined;
      return apiUrl;
    }

    function getReasonMarkedDone(item, now) {
      const ts = now || Date.now();
      if (item.isClosed && (item.read || item.type === 'subscribed'))
        return 'Closed / merged';
      if (/(?:chore|build)\((?:deps|deps-dev)\): (?:update|bump)/.test(item.title))
        return 'Renovate bot | Dependabot';
      if (/\/pull\/\d+\/files\//.test(item.url))
        return 'New commit pushed to PR';
      if (item.type === 'ci activity' && /workflow run cancell?ed/.test(item.title))
        return 'GH PR Audit Action workflow run cancelled';
      if (
        item.timestamp
        && (item.type === 'review requested' || item.type === 'ci activity')
        && ts - item.timestamp > STALE_NOTIFICATION_TIMEOUT
      ) {
        return 'Stale ' + item.type + ' (older than 2 days)';
      }
      return undefined;
    }

    function getReactionBadges(reactions) {
      if (!reactions)
        return [];
      const badges = [];
      for (const entry of Object.entries(reactions)) {
        const key = entry[0];
        if (key === 'total_count')
          continue;
        const count = Number(entry[1]);
        const emoji = REACTIONS_MAP[key];
        if (emoji && count >= 3)
          badges.push({ emoji: emoji, count: count });
      }
      return badges;
    }

    function readConfig() {
      try {
        const raw = globalThis.localStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : {};
      }
      catch {
        return {};
      }
    }

    function writeConfig(config) {
      try {
        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
      }
      catch {
        // ignore storage errors
      }
    }

    function readDetailsCache() {
      try {
        const raw = globalThis.localStorage.getItem(DETAILS_CACHE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        const now = Date.now();
        for (const key of Object.keys(parsed)) {
          if (now - parsed[key].lastUpdated > DETAILS_CACHE_TIMEOUT)
            delete parsed[key];
        }
        return parsed;
      }
      catch {
        return {};
      }
    }

    function writeDetailsCache(cache) {
      try {
        globalThis.localStorage.setItem(DETAILS_CACHE_KEY, JSON.stringify(cache));
      }
      catch {
        // ignore storage errors
      }
    }

    function createApiHeaders() {
      let token = '';
      try {
        token = globalThis.localStorage.getItem(GITHUB_TOKEN_STORAGE_KEY) || '';
      }
      catch {
        token = '';
      }
      const headers = { 'Content-Type': 'application/vnd.github+json' };
      if (token)
        headers.Authorization = 'Bearer ' + token;
      return headers;
    }

    async function fetchDetail(item, detailsCache) {
      if (detailsCache[item.urlBare] && detailsCache[item.urlBare].subject)
        return detailsCache[item.urlBare].subject;
      const apiUrl = toGitHubApiUrl(item.urlBare);
      if (!apiUrl || typeof fetch !== 'function')
        return undefined;
      try {
        const response = await fetch(apiUrl, { headers: createApiHeaders() });
        const data = await response.json();
        detailsCache[item.urlBare] = {
          url: item.urlBare,
          lastUpdated: Date.now(),
          subject: data,
        };
        writeDetailsCache(detailsCache);
        return data;
      }
      catch {
        return undefined;
      }
    }

    async function renderBody(item, subject, detailsCache) {
      if (!subject.body || typeof fetch !== 'function')
        return undefined;
      if (detailsCache[item.urlBare] && detailsCache[item.urlBare].bodyHtml)
        return detailsCache[item.urlBare].bodyHtml;

      const repoName = (subject.repository && subject.repository.full_name)
        || item.urlBare.split('/').slice(3, 5).join('/');

      try {
        const response = await fetch('https://api.github.com/markdown', {
          method: 'POST',
          body: JSON.stringify({
            text: subject.body,
            mode: 'gfm',
            context: repoName,
          }),
          headers: createApiHeaders(),
        });
        const bodyHtml = await response.text();
        if (detailsCache[item.urlBare]) {
          detailsCache[item.urlBare].bodyHtml = bodyHtml;
          writeDetailsCache(detailsCache);
        }
        return bodyHtml;
      }
      catch {
        return undefined;
      }
    }

    function registerReactions(item, subject) {
      const badges = getReactionBadges(subject.reactions);
      if (badges.length === 0)
        return;
      const avatarStack = item.el.querySelector('.AvatarStack');
      if (!avatarStack || !avatarStack.parentElement)
        return;
      if (avatarStack.parentElement.querySelector('[data-rgu-reactions="true"]'))
        return;

      const reactionsEl = document.createElement('div');
      reactionsEl.setAttribute('data-rgu-reactions', 'true');
      reactionsEl.classList.add('Label', 'color-fg-muted');
      Object.assign(reactionsEl.style, {
        display: 'flex',
        gap: '0.4em',
        alignItems: 'center',
        marginRight: '-1.5em',
      });
      for (const badge of badges) {
        const span = document.createElement('span');
        span.textContent = badge.emoji + ' ' + badge.count;
        reactionsEl.append(span);
      }
      avatarStack.parentElement.insertBefore(reactionsEl, avatarStack.nextElementSibling);
    }

    function createPopupController(detailsCache) {
      let currentPopup;
      let currentItem;
      const cleanups = [];

      function removeCurrent() {
        if (currentPopup && currentPopup.parentElement === document.body)
          currentPopup.remove();
        currentPopup = undefined;
      }

      function registerPopup(item, subject) {
        if (!subject.body)
          return;
        const titleEl = item.el.querySelector('.markdown-title');
        if (!titleEl)
          return;

        let initPromise;

        async function initPopup() {
          const bodyHtml = await renderBody(item, subject, detailsCache);

          const container = document.createElement('div');
          container.className = 'Popover js-hovercard-content position-absolute';

          const bodyBoxEl = document.createElement('div');
          bodyBoxEl.className = 'Popover-message Popover-message--large Box color-shadow-large Popover-message--top-right';
          bodyBoxEl.setAttribute('style', 'overflow: auto; width: 800px; max-height: 500px;');

          const contentEl = document.createElement('div');
          contentEl.className = 'comment-body markdown-body js-comment-body';
          contentEl.innerHTML = bodyHtml || '';
          contentEl.setAttribute('style', 'padding: 1rem 1rem; transform-origin: left top;');

          if (subject.user) {
            const userAvatar = document.createElement('a');
            userAvatar.className = 'author text-bold Link--primary';
            Object.assign(userAvatar.style, {
              display: 'flex',
              alignItems: 'center',
              gap: '0.4em',
            });
            if (subject.user.html_url)
              userAvatar.href = subject.user.html_url;

            const img = document.createElement('img');
            img.alt = '@' + (subject.user.login || '');
            img.className = 'avatar avatar-user';
            img.height = 18;
            img.width = 18;
            if (subject.user.avatar_url)
              img.src = subject.user.avatar_url;

            const loginSpan = document.createElement('span');
            loginSpan.textContent = subject.user.login || '';
            userAvatar.append(img, loginSpan);

            const time = document.createElement('relative-time');
            if (subject.created_at)
              time.setAttribute('datetime', subject.created_at);
            time.className = 'color-fg-muted';
            time.style.marginLeft = '0.4em';

            const p = document.createElement('p');
            Object.assign(p.style, {
              display: 'flex',
              alignItems: 'center',
              gap: '0.25em',
            });
            p.append(userAvatar, time);
            contentEl.prepend(p);
          }

          bodyBoxEl.append(contentEl);
          container.append(bodyBoxEl);

          container.addEventListener('mouseenter', function () {
            void popupShow();
          });
          container.addEventListener('mouseleave', function () {
            if (currentPopup === container)
              removeCurrent();
          });

          return container;
        }

        async function popupShow() {
          currentItem = item;
          if (!initPromise)
            initPromise = initPopup();
          const popupEl = await initPromise;
          removeCurrent();
          const box = titleEl.getBoundingClientRect();
          popupEl.setAttribute(
            'style',
            'display: block; outline: none; top: '
              + (box.top + box.height + (globalThis.scrollY || 0) + 5)
              + 'px; left: '
              + (box.left - 10)
              + 'px; z-index: 100;',
          );
          document.body.append(popupEl);
          currentPopup = popupEl;
        }

        const onMouseEnter = function () {
          void popupShow();
        };
        const onMouseLeave = function () {
          if (currentItem === item)
            currentItem = undefined;
          setTimeout(function () {
            if (!currentItem)
              removeCurrent();
          }, 500);
        };

        titleEl.addEventListener('mouseenter', onMouseEnter);
        titleEl.addEventListener('mouseleave', onMouseLeave);
        cleanups.push(function () {
          titleEl.removeEventListener('mouseenter', onMouseEnter);
          titleEl.removeEventListener('mouseleave', onMouseLeave);
        });
      }

      return {
        registerPopup: registerPopup,
        cleanup: function () {
          removeCurrent();
          currentItem = undefined;
          for (const fn of cleanups)
            fn();
          cleanups.length = 0;
        },
      };
    }

    function detectStatus(el) {
      if (el.querySelector('.color-fg-open'))
        return 'open';
      if (el.querySelector('.color-fg-done'))
        return 'done';
      if (el.querySelector('.color-fg-closed'))
        return 'closed';
      if (el.querySelector('.color-fg-muted'))
        return 'muted';
      return 'unknown';
    }

    function hideElementReversibly(el, cleanups) {
      if (!el)
        return;
      el.setAttribute('data-rgu-hidden', 'true');
      cleanups.push(function () {
        el.removeAttribute('data-rgu-hidden');
      });
    }

    function colorizeNotificationType(el, notificationType, cleanups) {
      const prevColor = el.style.color;
      if (notificationType === 'mention') {
        el.classList.add('color-fg-open');
        cleanups.push(function () { el.classList.remove('color-fg-open'); });
      }
      else if (notificationType === 'author') {
        el.style.color = 'var(--color-scale-green-5)';
        cleanups.push(function () { el.style.color = prevColor; });
      }
      else if (notificationType === 'ci activity' || notificationType === 'state change') {
        el.classList.add('color-fg-muted');
        cleanups.push(function () { el.classList.remove('color-fg-muted'); });
      }
      else if (notificationType === 'commented') {
        el.style.color = 'var(--color-scale-blue-4)';
        cleanups.push(function () { el.style.color = prevColor; });
      }
      else if (notificationType === 'subscribed') {
        hideElementReversibly(el, cleanups);
      }
      else if (notificationType === 'review requested') {
        el.classList.add('color-fg-done');
        cleanups.push(function () { el.classList.remove('color-fg-done'); });
      }
    }

    function externalizeLinks() {
      for (const anchor of Array.from(document.querySelectorAll('a'))) {
        const target = getExternalLinkTarget(anchor.href || '');
        if (target)
          anchor.target = target;
      }
    }

    function hideBotAvatars(cleanups) {
      for (const avatar of Array.from(document.querySelectorAll('.AvatarStack-body > a'))) {
        const rawHref = avatar.getAttribute('href') || avatar.href || '';
        if (isBotAppHref(rawHref) || isBotAppHref(avatar.href || ''))
          hideElementReversibly(avatar, cleanups);
      }
    }

    function hasNewNotifications() {
      return Boolean(document.querySelector('.js-updatable-content a[href="/notifications?query="]'));
    }

    function refreshNotifications() {
      if (!isNotificationPage(new URL(globalThis.location.href)))
        return;
      const button = document.querySelector('.filter-list a[href="/notifications"]');
      if (button && typeof button.click === 'function')
        button.click();
      else if (globalThis.location && typeof globalThis.location.reload === 'function')
        globalThis.location.reload();
    }

    function autoMarkDone(items) {
      let count = 0;
      for (const item of items) {
        if (item.starred)
          continue;
        if (!getReasonMarkedDone(item))
          continue;
        count++;
        item.markDone();
      }
      if (count >= 5)
        setTimeout(refreshNotifications, 200);
    }

    function enhanceNotificationRow(el, config, detailsCache, popupController, cleanups) {
      const linkEl = el.querySelector('a.notification-list-item-link');
      const avatarStack = el.querySelector('.AvatarStack');
      const notificationTypeEl = avatarStack ? avatarStack.nextElementSibling : null;
      const titleEl = el.querySelector('.markdown-title');
      if (!linkEl || !notificationTypeEl || !titleEl)
        return undefined;

      const itemUrl = linkEl.href || '';
      const status = detectStatus(el);
      const notificationType = (notificationTypeEl.textContent || '').trim();
      const timeEl = el.querySelector('relative-time');
      const datetime = timeEl ? timeEl.getAttribute('datetime') : null;
      const timestamp = datetime ? new Date(datetime).getTime() : undefined;

      const item = {
        title: (titleEl.textContent || '').trim(),
        el: el,
        url: itemUrl,
        urlBare: stripUrlFragmentAndQuery(itemUrl),
        read: el.classList.contains('notification-read'),
        starred: el.classList.contains('notification-starred'),
        type: notificationType,
        status: status,
        isClosed: status === 'closed' || status === 'done' || status === 'muted',
        timestamp: timestamp,
        markDone: function () {
          const checkIcon = el.querySelector('button[type=submit] .octicon-check');
          const submitButton = checkIcon ? checkIcon.closest('button[type=submit]') : null;
          if (submitButton && typeof submitButton.click === 'function')
            submitButton.click();
        },
      };

      colorizeNotificationType(notificationTypeEl, notificationType, cleanups);

      const plusOneEl = Array.from(el.querySelectorAll('.d-md-flex')).find(function (node) {
        return (node.textContent || '').trim().startsWith('+');
      });
      hideElementReversibly(plusOneEl, cleanups);

      if (config.notificationsHideIssueNumber) {
        const secondChild = linkEl.children && linkEl.children[1];
        const firstGrandChild = secondChild && secondChild.children && secondChild.children[0];
        const issueNo = firstGrandChild ? firstGrandChild.querySelector('.color-fg-muted') : null;
        if (issueNo && (issueNo.textContent || '').trim().startsWith('#'))
          hideElementReversibly(issueNo, cleanups);
      }

      if (config.notificationsShowDetails || config.notificationsShowReactions) {
        void fetchDetail(item, detailsCache).then(function (subject) {
          if (!subject)
            return;
          if (config.notificationsShowReactions)
            registerReactions(item, subject);
          if (config.notificationsShowDetails)
            popupController.registerPopup(item, subject);
        });
      }

      el.classList.add('enhanced-notification');
      cleanups.push(function () {
        el.classList.remove('enhanced-notification');
        el.querySelectorAll('[data-rgu-reactions="true"]').forEach(function (node) {
          node.remove();
        });
      });
      return item;
    }

    function setupNotificationsInbox(url, config) {
      const cleanups = [];
      const detailsCache = readDetailsCache();
      const popupController = createPopupController(detailsCache);
      cleanups.push(popupController.cleanup);

      const onVisibilityChange = function () {
        if (document.visibilityState === 'visible')
          refreshNotifications();
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      cleanups.push(function () {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      });

      const checkAllRoot = document.querySelector('.js-check-all-container');
      const checkAllContainer = checkAllRoot && checkAllRoot.children ? checkAllRoot.children[0] : null;
      if (checkAllContainer && typeof MutationObserver !== 'undefined') {
        const observer = new MutationObserver(function () {
          if (hasNewNotifications())
            refreshNotifications();
        });
        observer.observe(checkAllContainer, { childList: true, subtree: true });
        cleanups.push(function () { observer.disconnect(); });
      }

      const items = [];
      for (const el of Array.from(document.querySelectorAll('.notifications-list-item'))) {
        const item = enhanceNotificationRow(el, config, detailsCache, popupController, cleanups);
        if (item)
          items.push(item);
      }

      externalizeLinks();
      hideBotAvatars(cleanups);

      if (isInboxView(url.search) && config.notificationsAutoMarkDone)
        autoMarkDone(items);

      return function () {
        for (const fn of cleanups)
          fn();
      };
    }

    function bindAutoDoneButtons(buttons, config, key, clickDone) {
      const onClick = async function () {
        if (config[key]) {
          await new Promise(function (resolve) { setTimeout(resolve, 1000); });
          await clickDone();
        }
      };
      for (const button of buttons)
        button.addEventListener('click', onClick);
      return function () {
        for (const button of buttons)
          button.removeEventListener('click', onClick);
      };
    }

    function createAutoDoneCheckbox(labelText, config, key, persist) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      label.classList.add('color-fg-muted');
      input.type = 'checkbox';
      input.checked = Boolean(config[key]);
      input.addEventListener('change', function () {
        config[key] = input.checked;
        persist();
      });
      label.append(input, document.createTextNode(labelText));
      Object.assign(label.style, {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'end',
        gap: '5px',
        userSelect: 'none',
        fontWeight: '400',
      });
      return label;
    }

    function enhanceNotificationShelf(shelfConfig, persist) {
      const cleanups = [];

      function inject() {
        const shelf = document.querySelector('.js-notification-shelf');
        if (!shelf)
          return false;
        const doneButton = shelf.querySelector('button[aria-label="Done"]');
        if (!doneButton)
          return false;

        const fab = doneButton.cloneNode(true);
        fab.setAttribute('data-rgu-done-fab', 'true');
        fab.classList.remove('btn-sm');
        fab.classList.add('btn-hover-primary');
        Object.assign(fab.style, {
          position: 'fixed',
          right: '25px',
          bottom: '25px',
          zIndex: '999',
          aspectRatio: '1/1',
          borderRadius: '50%',
        });

        const clickDone = async function () {
          doneButton.click();
          await Promise.race([
            new Promise(function (resolve) {
              if (typeof MutationObserver === 'undefined') {
                resolve();
                return;
              }
              const observer = new MutationObserver(function () {
                resolve();
                observer.disconnect();
              });
              observer.observe(shelf, { childList: true, subtree: true, attributes: true });
            }),
            new Promise(function (resolve) { setTimeout(resolve, 1000); }),
          ]);
          fab.remove();
        };

        fab.addEventListener('click', function () {
          void clickDone();
        });

        const onKeyDown = function (event) {
          if (isLightboxOpen())
            return;
          if (event.altKey && (event.code === 'KeyX' || event.key === 'x')) {
            event.preventDefault();
            void clickDone();
          }
        };

        const commentActions = document.querySelector('#partial-new-comment-form-actions');
        if (commentActions && commentActions.parentElement) {
          const label = createAutoDoneCheckbox(' Mark done after comment', shelfConfig, 'markDoneAfterComment', persist);
          const wrapper = document.createElement('div');
          wrapper.setAttribute('data-rgu-auto-done', 'comment');
          wrapper.style.paddingBottom = '5px';
          wrapper.append(label);
          commentActions.parentElement.prepend(wrapper);

          const commentButton = commentActions.querySelector('button.btn-primary[type="submit"]');
          const closeButton = commentActions.querySelector('[name="comment_and_close"]');
          const buttons = [commentButton, closeButton].filter(Boolean);
          const unbindButtons = bindAutoDoneButtons(buttons, shelfConfig, 'markDoneAfterComment', clickDone);
          cleanups.push(function () {
            wrapper.remove();
            unbindButtons();
          });
        }

        const mergeMessage = document.querySelector('.merge-message');
        if (mergeMessage) {
          const label = createAutoDoneCheckbox(' Mark done after merge', shelfConfig, 'markDoneAfterMerge', persist);
          label.setAttribute('data-rgu-auto-done', 'merge');
          mergeMessage.prepend(label);

          const buttons = Array.from(mergeMessage.querySelectorAll('.js-auto-merge-box button'));
          const unbindButtons = bindAutoDoneButtons(buttons, shelfConfig, 'markDoneAfterMerge', clickDone);
          cleanups.push(function () {
            label.remove();
            unbindButtons();
          });
        }

        document.body.append(fab);
        document.addEventListener('keydown', onKeyDown);
        cleanups.push(function () {
          fab.remove();
          document.removeEventListener('keydown', onKeyDown);
        });
        return true;
      }

      if (!inject() && typeof MutationObserver !== 'undefined') {
        const turboBody = document.querySelector('[data-turbo-body]');
        if (turboBody) {
          const observer = new MutationObserver(function (mutationList) {
            const found = mutationList.some(function (mutation) {
              return mutation.type === 'childList'
                && Array.from(mutation.addedNodes).some(function (node) {
                  return node && node.classList && node.classList.contains('js-notification-shelf');
                });
            });
            if (found) {
              inject();
              observer.disconnect();
            }
          });
          observer.observe(turboBody, { childList: true });
          cleanups.push(function () { observer.disconnect(); });
        }
      }

      return function () {
        for (const fn of cleanups)
          fn();
        cleanups.length = 0;
      };
    }

    return {
      id: 'notifications',
      isEnabled: function (config) {
        return Boolean(config.notifications);
      },
      match: function () {
        return true;
      },
      setup: function (ctx) {
        if (isArchivePage(ctx.url)) {
          globalThis.location.pathname = '/notifications';
          return;
        }

        if (isNotificationPage(ctx.url))
          return setupNotificationsInbox(ctx.url, ctx.config);

        if (ctx.config.notificationsEnhanceShelf) {
          const shelfConfig = readConfig();
          return enhanceNotificationShelf(shelfConfig, function () { writeConfig(shelfConfig); });
        }
      },
    };
  }
`
