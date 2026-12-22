// @env node
// Last Read Indicator runtime ported from https://github.com/antfu/refined-github-userscript (MIT License © 2022-PRESENT Anthony Fu)

export const LAST_READ_RUNTIME_SOURCE = String.raw`
  function createLastReadFeature() {
    const STORAGE_KEY = 'refined-github-last-read';
    const ANCHOR_CLASS = 'refined-github-last-read-anchor';
    const PATH_PATTERN = /\/(pull|issues|discussions)\/(\d+)$/;

    let lastProcessedPath;
    let lastDisplayedRecord;

    function matchLastReadPath(pathname) {
      return PATH_PATTERN.test(pathname) ? pathname : undefined;
    }

    function getStoredAnchorsFor(pathname) {
      const key = STORAGE_KEY + ':' + pathname;
      try {
        const stored = globalThis.localStorage.getItem(key);
        if (!stored)
          return [];
        const parsed = JSON.parse(stored);
        return Array.isArray(parsed) ? parsed : [];
      }
      catch {
        return [];
      }
    }

    function setStoredAnchorsFor(pathname, records) {
      const key = STORAGE_KEY + ':' + pathname;
      try {
        globalThis.localStorage.setItem(key, JSON.stringify(records));
      }
      catch {
        // ignore storage quota errors
      }
    }

    function getSessionId() {
      const key = STORAGE_KEY + ':session-id';
      try {
        let sessionId = globalThis.sessionStorage.getItem(key);
        if (!sessionId) {
          sessionId = new Date().toISOString();
          globalThis.sessionStorage.setItem(key, sessionId);
        }
        return sessionId;
      }
      catch {
        return new Date().toISOString();
      }
    }

    function queryLatestTimelineAnchor() {
      const legacyTimelines = Array.from(document.querySelectorAll('.js-timeline-item'));
      const legacyLast = legacyTimelines[legacyTimelines.length - 1];
      if (legacyLast)
        return legacyLast.getAttribute('data-gid') || undefined;

      const newTimelines = Array.from(document.querySelectorAll('[data-timeline-event-id]'));
      const newLast = newTimelines[newTimelines.length - 1];
      if (newLast)
        return newLast.getAttribute('data-timeline-event-id') || undefined;

      return undefined;
    }

    function createDividerLine() {
      const line = document.createElement('div');
      Object.assign(line.style, {
        height: '1px',
        width: '100%',
        backgroundColor: 'var(--display-orange-borderColor-emphasis)',
        margin: 'auto',
      });
      return line;
    }

    function createRelativeTimeTag(time) {
      const tag = document.createElement('relative-time');
      tag.setAttribute('datetime', new Date(time).toISOString());
      return tag;
    }

    function findTimelineElement(anchorId) {
      const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(anchorId)
        : anchorId.replace(/"/g, '\\"');
      return document.querySelector('.js-timeline-item[data-gid="' + escaped + '"]')
        || document.querySelector('[data-timeline-event-id="' + escaped + '"]');
    }

    function removeAnchors() {
      document.querySelectorAll('.' + ANCHOR_CLASS).forEach(function (el) {
        el.remove();
      });
    }

    function insertAfterAnchor(record, autoScroll) {
      removeAnchors();

      const timeline = findTimelineElement(record.anchor);
      if (!timeline)
        return undefined;

      const anchor = document.createElement('div');
      anchor.className = ANCHOR_CLASS;
      Object.assign(anchor.style, {
        padding: '8px',
        color: 'var(--display-orange-fgColor)',
        borderRadius: '6px',
        margin: '8px 0',
        display: 'grid',
        gap: '0.25rem',
        gridTemplateColumns: '1fr auto auto 1fr',
      });

      anchor.append(
        createDividerLine(),
        document.createTextNode('Last read until here'),
        createRelativeTimeTag(record.time),
        createDividerLine(),
      );
      timeline.after(anchor);

      if (autoScroll && typeof anchor.scrollIntoView === 'function')
        anchor.scrollIntoView({ behavior: 'smooth', block: 'center' });

      return anchor;
    }

    return {
      id: 'last-read',
      isEnabled: function (config) {
        return Boolean(config.lastRead);
      },
      match: function (url) {
        return Boolean(matchLastReadPath(url.pathname));
      },
      setup: function (ctx) {
        const pathname = matchLastReadPath(ctx.url.pathname);
        if (!pathname)
          return;

        const cleanups = [];

        function applyForCurrentTimeline() {
          const latest = queryLatestTimelineAnchor();
          if (!latest)
            return false;

          const isSamePath = ctx.previousUrl && ctx.previousUrl.pathname === pathname && pathname === lastProcessedPath;
          const stored = getStoredAnchorsFor(pathname);
          const displayRecord = isSamePath ? lastDisplayedRecord : stored[0];

          if (!isSamePath) {
            lastProcessedPath = pathname;
            lastDisplayedRecord = displayRecord;

            if (latest !== (displayRecord && displayRecord.anchor)) {
              stored.unshift({
                anchor: latest,
                time: Date.now(),
                session: getSessionId(),
              });
              setStoredAnchorsFor(pathname, stored);
            }
          }

          if (displayRecord && !document.querySelector('.' + ANCHOR_CLASS))
            insertAfterAnchor(displayRecord, Boolean(ctx.config.lastReadAutoScroll) && !isSamePath);

          return true;
        }

        if (!applyForCurrentTimeline() && typeof MutationObserver !== 'undefined' && document.body) {
          let settled = false;
          const observer = new MutationObserver(function () {
            if (settled)
              return;
            if (applyForCurrentTimeline()) {
              settled = true;
              observer.disconnect();
            }
          });
          observer.observe(document.body, { childList: true, subtree: true });
          const timer = setTimeout(function () {
            settled = true;
            observer.disconnect();
          }, 10000);
          cleanups.push(function () {
            settled = true;
            clearTimeout(timer);
            observer.disconnect();
          });
        }

        return function () {
          for (const fn of cleanups)
            fn();
          removeAnchors();
        };
      },
    };
  }
`
