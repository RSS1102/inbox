// @env node
// Image Lightbox runtime ported from https://github.com/antfu/refined-github-userscript (MIT License © 2022-PRESENT Anthony Fu)

export const IMAGE_LIGHTBOX_RUNTIME_SOURCE = String.raw`
  function createImageLightboxFeature() {
    const LIGHTBOX_CLASS = 'rgu-image-lightbox';
    const LIGHTBOX_ACTIVE_CLASS = 'rgu-image-lightbox-active';
    const LIGHTBOX_OPEN_CLASS = 'rgu-image-lightbox-open';
    const MARKDOWN_BODY_SELECTOR = '.markdown-body, [data-testid="markdown-body"]';
    const TITLE_SEPARATOR = ' · ';
    const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6';
    const BLOCK_CONTAINER_SELECTOR = 'p, li, blockquote, div';
    const PR_OR_ISSUE_PATH_PATTERN = /^\/[^/]+\/[^/]+\/(?:pull|issues)\/\d+(?:\/.*)?$/;
    const IMAGE_EXTENSION_PATTERN = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|tiff?|heic|svg)$/i;
    const MAX_TABLE_COLSPAN = 64;
    const MAX_TABLE_GRID_WRITES = 10000;
    const SVG_NS = 'http://www.w3.org/2000/svg';

    const GITHUB_IMAGE_HOSTS = new Set([
      'user-images.githubusercontent.com',
      'private-user-images.githubusercontent.com',
      'camo.githubusercontent.com',
      'raw.githubusercontent.com',
      'cloud.githubusercontent.com',
      'objects.githubusercontent.com',
    ]);

    const BADGE_HOSTS = new Set([
      'img.shields.io',
      'shields.io',
      'badgen.net',
      'flat.badgen.net',
      'badge.fury.io',
    ]);

    const GITHUB_ASSET_PATH_PATTERNS = [
      /^\/user-attachments\/assets\/.+/i,
      /^\/[^/]+\/[^/]+\/assets\/.+/i,
      /^\/[^/]+\/[^/]+\/raw\/.+/i,
      /^\/[^/]+\/[^/]+\/blob\/.+\.(?:png|jpe?g|gif|webp|avif|bmp|ico|tiff?|heic|svg)$/i,
    ];

    const GENERIC_ALT_PATTERNS = [
      /^(?:image|img|photo|picture|screen\s?shot|capture|attachment|preview|untitled|figure)(?:(?:\s*[#\-_]\s*|\s+)\d+|\d+)?(?:\.[0-9a-z]{2,5})?$/i,
      /^(?:screen\s?shot|cleanshot|pasted\s+image|scr|img)[\s\-_]+\d{4}[\s\-._]\d{2}[\s\-._]\d{2}/i,
      /^(?:img|dsc|pxl|scr)[-_]\d{3,}/i,
      /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}(?:\.[0-9a-z]{2,5})?$/i,
      /^[\da-f]{16,}(?:\.[0-9a-z]{2,5})?$/i,
    ];

    const ICON_PATHS = {
      chevronLeft: [
        'M9.78 12.78a.75.75 0 0 1-1.06 0L4.47 8.53a.75.75 0 0 1 0-1.06l4.25-4.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042L6.06 8l3.72 3.72a.75.75 0 0 1 0 1.06Z',
      ],
      chevronRight: [
        'M6.22 3.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L9.94 8 6.22 4.28a.75.75 0 0 1 0-1.06Z',
      ],
      linkExternal: [
        'M3.75 2h3.5a.75.75 0 0 1 0 1.5h-3.5a.25.25 0 0 0-.25.25v8.5c0 .138.112.25.25.25h8.5a.25.25 0 0 0 .25-.25v-3.5a.75.75 0 0 1 1.5 0v3.5A1.75 1.75 0 0 1 12.25 14h-8.5A1.75 1.75 0 0 1 2 12.25v-8.5C2 2.784 2.784 2 3.75 2Zm6.854-1h4.146a.25.25 0 0 1 .25.25v4.146a.25.25 0 0 1-.427.177L13.03 4.03 9.28 7.78a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042l3.75-3.75-1.543-1.543A.25.25 0 0 1 10.604 1Z',
      ],
      close: [
        'M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.749.749 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L8 9.06l-3.22 3.22a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z',
      ],
      zoomIn: [
        'M3.75 7.5a.75.75 0 0 1 .75-.75h2.25V4.5a.75.75 0 0 1 1.5 0v2.25h2.25a.75.75 0 0 1 0 1.5H8.25v2.25a.75.75 0 0 1-1.5 0V8.25H4.5a.75.75 0 0 1-.75-.75Z',
        'M7.5 0a7.5 7.5 0 0 1 5.807 12.247l2.473 2.473a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215l-2.473-2.473A7.5 7.5 0 1 1 7.5 0Zm0 1.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12Z',
      ],
      zoomOut: [
        'M4.5 6.75a.75.75 0 0 0 0 1.5h6a.75.75 0 0 0 0-1.5h-6Z',
        'M7.5 0a7.5 7.5 0 0 1 5.807 12.247l2.473 2.473a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215l-2.473-2.473A7.5 7.5 0 1 1 7.5 0Zm0 1.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12Z',
      ],
    };

    let activeLightbox;

    function isLightboxOpen() {
      return activeLightbox !== undefined;
    }

    function createIcon(name, size) {
      const dim = String(size || 16);
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('width', dim);
      svg.setAttribute('height', dim);
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('fill', 'currentColor');
      for (const d of ICON_PATHS[name]) {
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        svg.append(path);
      }
      return svg;
    }

    function normalizeWhitespace(text) {
      return String(text || '').replace(/\s+/g, ' ').trim();
    }

    function nonEmpty(value) {
      return value && value.length > 0 ? value : undefined;
    }

    function tryParseUrl(raw, baseUrl) {
      try {
        return new URL(raw, baseUrl || 'https://github.com');
      }
      catch {
        return undefined;
      }
    }

    function normalizeUrlForComparison(raw, baseUrl) {
      if (!raw)
        return undefined;
      const trimmed = raw.trim();
      if (!trimmed)
        return undefined;
      const parsed = tryParseUrl(trimmed, baseUrl);
      if (!parsed)
        return trimmed;
      parsed.hash = '';
      return parsed.href;
    }

    function isBadgeOrIconUrl(rawUrl, baseUrl) {
      const parsed = tryParseUrl(rawUrl, baseUrl);
      if (!parsed)
        return false;
      const host = parsed.hostname.toLowerCase();
      if (host === 'avatars.githubusercontent.com' || BADGE_HOSTS.has(host))
        return true;
      return host === 'github.githubassets.com' && parsed.pathname.includes('/images/icons/emoji/');
    }

    function isImageAnchorHref(href, imageUrls, baseUrl) {
      const trimmed = href.trim();
      if (!trimmed || trimmed === '#' || /^data:image\//i.test(trimmed))
        return true;

      const normalizedHref = normalizeUrlForComparison(trimmed, baseUrl);
      const candidates = [imageUrls.currentSrc, imageUrls.src, imageUrls.canonicalSrc]
        .map(function (c) { return normalizeUrlForComparison(c, baseUrl); })
        .filter(Boolean);

      if (normalizedHref && candidates.includes(normalizedHref))
        return true;

      const parsed = tryParseUrl(trimmed, baseUrl);
      if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:'))
        return false;

      const host = parsed.hostname.toLowerCase();
      if (
        GITHUB_IMAGE_HOSTS.has(host)
        || /^github-production-user-asset-[^.]+\.s3\.amazonaws\.com$/.test(host)
      ) {
        return true;
      }

      if (host === 'github.com' || host.endsWith('.github.com')) {
        if (GITHUB_ASSET_PATH_PATTERNS.some(function (p) { return p.test(parsed.pathname); }))
          return true;
        const rawParam = parsed.searchParams.get('raw');
        if ((rawParam === 'true' || rawParam === '1') && IMAGE_EXTENSION_PATTERN.test(parsed.pathname))
          return true;
      }

      return IMAGE_EXTENSION_PATTERN.test(parsed.pathname);
    }

    function isTinyOrBadgeDimensions(width, height) {
      if (width <= 0 || height <= 0)
        return false;
      return (width <= 32 && height <= 32) || (height <= 24 && width <= 240);
    }

    function hasExcludedImageClass(classNames) {
      if (!classNames)
        return false;
      return classNames.some(function (name) {
        return name === 'emoji' || name === 'avatar' || name.startsWith('avatar-');
      });
    }

    function hasTinyImageDimensions(input) {
      const renderedWidth = input.renderedWidth || 0;
      const renderedHeight = input.renderedHeight || 0;
      if (isTinyOrBadgeDimensions(renderedWidth, renderedHeight))
        return true;
      const naturalWidth = input.naturalWidth || 0;
      const naturalHeight = input.naturalHeight || 0;
      return renderedWidth === 0 && renderedHeight === 0 && isTinyOrBadgeDimensions(naturalWidth, naturalHeight);
    }

    function isEligibleLightboxImageInfo(input) {
      if (!input.inMarkdownBody || input.inEmojiElement || input.inInteractiveControl || input.isHidden)
        return false;

      const activeSource = (nonEmpty(input.currentSrc) || input.src || '').trim();
      if (!activeSource || hasExcludedImageClass(input.classNames))
        return false;

      const baseUrl = input.baseUrl || 'https://github.com';
      if (isBadgeOrIconUrl(activeSource, baseUrl) || (input.canonicalSrc && isBadgeOrIconUrl(input.canonicalSrc, baseUrl)))
        return false;

      if (
        input.anchorHref !== undefined
        && !isImageAnchorHref(
          input.anchorHref,
          { src: input.src, currentSrc: input.currentSrc, canonicalSrc: input.canonicalSrc },
          baseUrl,
        )
      ) {
        return false;
      }

      return !hasTinyImageDimensions(input);
    }

    function isParentheticalNoise(inner) {
      const trimmed = inner.trim();
      if (!trimmed || trimmed.startsWith('/') || trimmed.includes('://'))
        return true;
      if (/[&?][^\s&=?]+=/.test(trimmed))
        return true;
      return /^\.{0,2}\/[\w\-./]+$/.test(trimmed)
        || /^[\w\-.]+(?:\/[\w\-.]+)+\.[0-9a-z]{1,6}$/i.test(trimmed);
    }

    function cleanHeadingText(raw) {
      let text = normalizeWhitespace(raw);
      if (!text)
        return '';

      if (text.endsWith(')')) {
        const openIndex = text.lastIndexOf('(');
        if (openIndex > 0 && text.indexOf(')', openIndex) === text.length - 1) {
          const prefix = text.slice(0, openIndex).trim();
          const inner = text.slice(openIndex + 1, -1);
          if (prefix && isParentheticalNoise(inner))
            text = prefix;
        }
      }

      return text.replace(/[:：]\s*$/, '').trim();
    }

    function isGenericAltText(alt) {
      const cleaned = normalizeWhitespace(alt);
      if (!cleaned)
        return true;
      return GENERIC_ALT_PATTERNS.some(function (p) { return p.test(cleaned); });
    }

    function dedupeTitleSegments(rawSegments) {
      const result = [];
      const seen = new Set();
      for (const raw of rawSegments) {
        if (!raw)
          continue;
        const cleaned = normalizeWhitespace(raw);
        if (!cleaned)
          continue;
        const key = cleaned.toLowerCase();
        if (seen.has(key))
          continue;
        seen.add(key);
        result.push(cleaned);
      }
      return result;
    }

    function placeCellInGrid(grid, placed, rowSpan, totalWrites) {
      let writes = totalWrites;
      for (let deltaRow = 0; deltaRow < rowSpan; deltaRow++) {
        const targetRow = placed.rowIndex + deltaRow;
        let rowMap = grid[targetRow];
        if (!rowMap) {
          rowMap = new Map();
          grid[targetRow] = rowMap;
        }
        for (let deltaColumn = 0; deltaColumn < placed.colSpan; deltaColumn++) {
          if (writes >= MAX_TABLE_GRID_WRITES)
            return undefined;
          writes++;
          const targetColumn = placed.colStart + deltaColumn;
          if (!rowMap.has(targetColumn))
            rowMap.set(targetColumn, placed);
        }
      }
      return writes;
    }

    function findSectionEnd(rows, startIndex) {
      const section = rows[startIndex].section;
      let end = startIndex + 1;
      while (end < rows.length && rows[end].section === section)
        end++;
      return end;
    }

    function nextFreeColumn(rowMap, startColumn) {
      let column = startColumn;
      while (rowMap.has(column))
        column++;
      return column;
    }

    function buildTableGrid(table, targetRowIndex, targetCellIndex) {
      const grid = [];
      let targetPlaced;
      let totalWrites = 0;
      let sectionEnd = 0;

      for (let rowIndex = 0; rowIndex < table.rows.length; rowIndex++) {
        const row = table.rows[rowIndex];
        if (!grid[rowIndex])
          grid[rowIndex] = new Map();
        const currentRow = grid[rowIndex];
        let column = 0;

        if (rowIndex >= sectionEnd)
          sectionEnd = findSectionEnd(table.rows, rowIndex);

        for (let cellIndex = 0; cellIndex < row.cells.length; cellIndex++) {
          const cell = row.cells[cellIndex];
          column = nextFreeColumn(currentRow, column);

          const colSpan = Math.min(MAX_TABLE_COLSPAN, Math.max(1, Math.floor(cell.colspan || 1)));
          const rowSpan = Math.min(sectionEnd - rowIndex, Math.max(1, Math.floor(cell.rowspan || 1)));
          const placed = { cell: cell, rowIndex: rowIndex, colStart: column, colSpan: colSpan };

          if (rowIndex === targetRowIndex && cellIndex === targetCellIndex)
            targetPlaced = placed;

          const nextWrites = placeCellInGrid(grid, placed, rowSpan, totalWrites);
          if (nextWrites === undefined)
            return undefined;

          totalWrites = nextWrites;
          column += colSpan;
        }
      }

      return { grid: grid, targetPlaced: targetPlaced };
    }

    function getHeaderRowIndices(table) {
      const explicitIndices = [];
      for (let i = 0; i < table.rows.length; i++) {
        if (table.rows[i].section === 'thead')
          explicitIndices.push(i);
      }
      if (explicitIndices.length > 0)
        return explicitIndices;

      const firstRow = table.rows[0];
      if (firstRow && firstRow.cells.length > 0 && firstRow.cells.every(function (c) { return c.isHeader && !c.hasEligibleImage; }))
        return [0];

      return [];
    }

    function resolveTableCellLabels(table, targetRowIndex, targetCellIndex) {
      const built = buildTableGrid(table, targetRowIndex, targetCellIndex);
      if (!built || !built.targetPlaced)
        return { rowLabel: undefined, colHeaders: [], cellText: undefined };

      const grid = built.grid;
      const targetPlaced = built.targetPlaced;
      const headerRowIndices = getHeaderRowIndices(table);

      const colHeaders = [];
      const colEnd = targetPlaced.colStart + targetPlaced.colSpan;
      for (const headerRowIndex of headerRowIndices) {
        if (headerRowIndex === targetRowIndex)
          continue;
        const rowMap = grid[headerRowIndex];
        if (!rowMap)
          continue;
        const visited = new Set();
        for (let column = targetPlaced.colStart; column < colEnd; column++) {
          const headerPlaced = rowMap.get(column);
          if (!headerPlaced || visited.has(headerPlaced) || headerPlaced.cell.hasEligibleImage)
            continue;
          visited.add(headerPlaced);
          const text = cleanHeadingText(headerPlaced.cell.text);
          if (text)
            colHeaders.push(text);
        }
      }

      let rowLabel;
      const targetRowMap = grid[targetRowIndex];
      if (targetRowMap) {
        const visitedRow = new Set();
        for (let column = 0; column < targetPlaced.colStart; column++) {
          const candidate = targetRowMap.get(column);
          if (!candidate || visitedRow.has(candidate) || candidate.cell.hasEligibleImage)
            continue;
          visitedRow.add(candidate);
          const text = cleanHeadingText(candidate.cell.text);
          if (text) {
            rowLabel = text;
            break;
          }
        }
      }

      const cellText = nonEmpty(cleanHeadingText(targetPlaced.cell.text));
      return { rowLabel: rowLabel, colHeaders: dedupeTitleSegments(colHeaders), cellText: cellText };
    }

    function buildLightboxTitleSegments(context) {
      const headingAndSummary = context.summaryBeforeHeading
        ? [context.summary, context.heading]
        : [context.heading, context.summary];

      const rawStructural = headingAndSummary.concat(
        [context.boldLead, context.figcaption, context.rowLabel],
        context.colHeaders || [],
        [context.cellText],
      );

      const dedupedStructural = dedupeTitleSegments(
        rawStructural.map(function (part) { return part ? cleanHeadingText(part) : undefined; }),
      );

      const cleanedAlt = context.alt ? normalizeWhitespace(context.alt) : '';

      if (dedupedStructural.length > 0) {
        if (cleanedAlt && !isGenericAltText(cleanedAlt)) {
          const joinedLower = dedupedStructural.join(' ').toLowerCase();
          if (cleanedAlt.toLowerCase() !== joinedLower)
            return dedupeTitleSegments(dedupedStructural.concat([cleanedAlt]));
        }
        return dedupedStructural;
      }

      return cleanedAlt ? [cleanedAlt] : [];
    }

    function isElementHidden(element) {
      const closedDetails = element.closest('details:not([open])');
      if (closedDetails && !element.closest('summary'))
        return true;

      let current = element;
      while (current) {
        if (current.hasAttribute && current.hasAttribute('hidden'))
          return true;
        if (typeof globalThis.getComputedStyle === 'function' && current.nodeType === 1) {
          const style = globalThis.getComputedStyle(current);
          if (style && (style.display === 'none' || style.visibility === 'hidden'))
            return true;
        }
        if (current.matches && current.matches(MARKDOWN_BODY_SELECTOR))
          break;
        current = current.parentElement;
      }
      return false;
    }

    function isEligibleLightboxImage(image, container) {
      if (!container.contains(image) || image.closest('.' + LIGHTBOX_CLASS))
        return false;

      const anchor = image.closest('a[href]');
      const rect = typeof image.getBoundingClientRect === 'function'
        ? image.getBoundingClientRect()
        : { width: 0, height: 0 };

      return isEligibleLightboxImageInfo({
        src: image.getAttribute('src') || image.src || '',
        currentSrc: nonEmpty(image.currentSrc) || image.src || '',
        canonicalSrc: image.getAttribute('data-canonical-src') || undefined,
        anchorHref: anchor ? (anchor.getAttribute('href') || undefined) : undefined,
        classNames: Array.from(image.classList || []),
        inMarkdownBody: true,
        inEmojiElement: image.closest('g-emoji') !== null,
        inInteractiveControl: image.closest('button, summary') !== null,
        isHidden: isElementHidden(image),
        naturalWidth: image.naturalWidth || 0,
        naturalHeight: image.naturalHeight || 0,
        renderedWidth: rect.width || 0,
        renderedHeight: rect.height || 0,
        baseUrl: typeof globalThis.location === 'object' ? globalThis.location.origin : 'https://github.com',
      });
    }

    function getHeadingTextFromBlock(block) {
      if (/^H[1-6]$/.test(block.tagName))
        return nonEmpty(block.textContent);
      if (block.classList && block.classList.contains('markdown-heading')) {
        const h = block.querySelector(HEADING_SELECTOR);
        return h ? nonEmpty(h.textContent) : undefined;
      }
      return undefined;
    }

    function getBoldLeadTextFromParagraph(paragraph) {
      if (paragraph.tagName !== 'P' || paragraph.querySelector('img'))
        return undefined;
      const fullText = normalizeWhitespace(paragraph.textContent || '');
      if (!fullText || fullText.length > 120)
        return undefined;
      const boldNodes = Array.from(paragraph.querySelectorAll('strong, b'));
      if (boldNodes.length === 0)
        return undefined;
      const boldText = normalizeWhitespace(boldNodes.map(function (n) { return n.textContent || ''; }).join(' '));
      return boldText === fullText ? fullText : undefined;
    }

    function findInlineBoldLead(image) {
      const paragraph = image.closest('p');
      if (!paragraph)
        return undefined;
      const strong = paragraph.querySelector('strong, b');
      if (!strong || typeof strong.compareDocumentPosition !== 'function')
        return undefined;
      const position = strong.compareDocumentPosition(image);
      if ((position & 4) === 0)
        return undefined;
      const text = normalizeWhitespace(strong.textContent || '');
      return text && text.length <= 100 ? text : undefined;
    }

    function findPrecedingHeadingAndLead(anchorElement, stopBoundary) {
      let heading;
      let headingElement;
      let boldLead;
      let current = anchorElement;
      let checkedImmediateSibling = false;

      while (current && current !== stopBoundary) {
        let sibling = current.previousElementSibling;
        while (sibling) {
          if (sibling.tagName === 'HR')
            return { heading: heading, headingElement: headingElement, boldLead: boldLead };
          const headingText = getHeadingTextFromBlock(sibling);
          if (headingText)
            return { heading: headingText, headingElement: sibling, boldLead: boldLead };
          if (!checkedImmediateSibling) {
            boldLead = getBoldLeadTextFromParagraph(sibling);
            checkedImmediateSibling = true;
          }
          sibling = sibling.previousElementSibling;
        }
        current = current.parentElement;
      }

      return { heading: heading, headingElement: headingElement, boldLead: boldLead };
    }

    function buildTableModelFromDom(table, targetCell, markdownBody) {
      const rows = [];
      let targetRowIndex = -1;
      let targetCellIndex = -1;

      for (const tableRow of Array.from(table.rows || [])) {
        const parentTag = tableRow.parentElement ? tableRow.parentElement.tagName.toLowerCase() : '';
        let section = 'tbody';
        if (parentTag === 'thead')
          section = 'thead';
        else if (parentTag === 'tfoot')
          section = 'tfoot';

        const cells = [];
        const domCells = Array.from(tableRow.cells || []);
        for (let cellIndex = 0; cellIndex < domCells.length; cellIndex++) {
          const cell = domCells[cellIndex];
          if (cell === targetCell) {
            targetRowIndex = rows.length;
            targetCellIndex = cellIndex;
          }
          const images = Array.from(cell.querySelectorAll('img'));
          const hasEligibleImage = images.some(function (img) { return isEligibleLightboxImage(img, markdownBody); });
          cells.push({
            text: cell.textContent || '',
            isHeader: cell.tagName === 'TH',
            hasEligibleImage: hasEligibleImage,
            colspan: cell.colSpan || 1,
            rowspan: cell.rowSpan || 1,
          });
        }
        rows.push({ section: section, cells: cells });
      }

      return { model: { rows: rows }, targetRowIndex: targetRowIndex, targetCellIndex: targetCellIndex };
    }

    function getContainedClosest(selector, image, markdownBody) {
      const match = image.closest(selector);
      return match && markdownBody.contains(match) ? match : undefined;
    }

    function resolveAnchorAndTableLabels(image, markdownBody, figure) {
      const cell = getContainedClosest('td, th', image, markdownBody);
      const table = cell ? cell.closest('table') : null;
      if (cell && table && markdownBody.contains(table)) {
        const anchor = table.closest('markdown-accessiblity-table') || table;
        const built = buildTableModelFromDom(table, cell, markdownBody);
        return {
          anchor: anchor,
          inTable: true,
          tableLabels: resolveTableCellLabels(built.model, built.targetRowIndex, built.targetCellIndex),
        };
      }

      const candidateBlock = image.closest(BLOCK_CONTAINER_SELECTOR);
      const nonTableAnchor = figure
        || (candidateBlock && candidateBlock !== markdownBody && markdownBody.contains(candidateBlock)
          ? candidateBlock
          : image);

      return { anchor: nonTableAnchor, inTable: false, tableLabels: {} };
    }

    function extractLightboxTitleSegments(image, markdownBody) {
      const inDetails = getContainedClosest('details', image, markdownBody);
      const summaryNode = inDetails ? inDetails.querySelector(':scope > summary') : null;
      const summaryText = summaryNode ? nonEmpty(summaryNode.textContent) : undefined;

      const figure = getContainedClosest('figure', image, markdownBody);
      const figcaptionNode = figure ? figure.querySelector('figcaption') : null;
      const figcaptionText = figcaptionNode ? nonEmpty(figcaptionNode.textContent) : undefined;

      const resolved = resolveAnchorAndTableLabels(image, markdownBody, figure);
      const found = findPrecedingHeadingAndLead(resolved.anchor, markdownBody);

      return buildLightboxTitleSegments({
        heading: found.heading,
        summary: summaryText,
        summaryBeforeHeading: Boolean(inDetails && found.headingElement && inDetails.contains(found.headingElement)),
        boldLead: found.boldLead || (resolved.inTable ? undefined : findInlineBoldLead(image)),
        figcaption: figcaptionText,
        rowLabel: resolved.tableLabels.rowLabel,
        colHeaders: resolved.tableLabels.colHeaders,
        cellText: resolved.tableLabels.cellText,
        alt: image.alt || '',
      });
    }

    function collectLightboxItems(container) {
      const images = Array.from(container.querySelectorAll('img'));
      const items = [];
      for (const image of images) {
        if (!isEligibleLightboxImage(image, container))
          continue;
        const source = (nonEmpty(image.currentSrc) || image.src || '').trim();
        if (!source)
          continue;
        const anchor = image.closest('a[href]');
        const openUrl = nonEmpty(anchor && anchor.href) || source;
        const segments = extractLightboxTitleSegments(image, container);
        items.push({
          element: image,
          src: source,
          openUrl: openUrl,
          title: segments.join(TITLE_SEPARATOR),
          segments: segments,
          alt: (image.alt || '').trim(),
        });
      }
      return items;
    }

    function createEl(tag, className) {
      const el = document.createElement(tag);
      if (className)
        el.className = className;
      return el;
    }

    function renderTitle(titleElement, item) {
      titleElement.replaceChildren();
      titleElement.title = item.title;
      if (item.segments.length === 0) {
        titleElement.hidden = true;
        return;
      }
      titleElement.hidden = false;
      for (let index = 0; index < item.segments.length; index++) {
        if (index > 0) {
          const separator = createEl('span', LIGHTBOX_CLASS + '-separator');
          separator.textContent = TITLE_SEPARATOR;
          titleElement.append(separator);
        }
        const span = createEl(
          'span',
          index === item.segments.length - 1 ? LIGHTBOX_CLASS + '-segment-last' : undefined,
        );
        span.textContent = item.segments[index];
        titleElement.append(span);
      }
    }

    function applyZoomState(state, zoomed) {
      state.zoomed = zoomed;
      state.stageElement.classList.toggle(LIGHTBOX_CLASS + '-zoomed', zoomed);
      state.zoomButton.replaceChildren(createIcon(zoomed ? 'zoomOut' : 'zoomIn'));
      state.zoomButton.setAttribute('aria-label', zoomed ? 'Zoom out' : 'Zoom in');
      state.zoomButton.title = zoomed ? 'Fit to viewport' : 'Zoom in';
      state.zoomButton.setAttribute('aria-pressed', String(zoomed));

      if (!zoomed) {
        state.imageElement.style.width = '';
        if (typeof state.stageElement.scrollTo === 'function')
          state.stageElement.scrollTo(0, 0);
        return;
      }

      const stageRect = state.stageElement.getBoundingClientRect();
      const naturalWidth = state.imageElement.naturalWidth || 0;
      const naturalHeight = state.imageElement.naturalHeight || 0;
      if (
        naturalWidth > 0
        && naturalHeight > 0
        && naturalWidth <= stageRect.width - 64
        && naturalHeight <= stageRect.height - 64
      ) {
        state.imageElement.style.width = Math.round(naturalWidth * 1.5) + 'px';
      }
      else {
        state.imageElement.style.width = '';
      }
    }

    function renderActiveItem(state) {
      const item = state.items[state.index];
      if (!item)
        return;

      applyZoomState(state, false);
      state.imageElement.src = item.src;
      state.imageElement.alt = item.title || item.alt || 'Lightbox image';
      state.counterElement.textContent = (state.index + 1) + ' / ' + state.items.length;
      renderTitle(state.titleElement, item);

      state.openLink.href = item.openUrl;
      const hasMultiple = state.items.length > 1;
      state.previousButton.hidden = !hasMultiple;
      state.nextButton.hidden = !hasMultiple;
      state.navigationHintElement.hidden = !hasMultiple;
      state.dialog.setAttribute('aria-label', item.title ? 'Image lightbox: ' + item.title : 'Image lightbox');
    }

    function stepLightbox(delta) {
      if (!activeLightbox || activeLightbox.items.length <= 1)
        return;
      const count = activeLightbox.items.length;
      activeLightbox.index = (activeLightbox.index + delta + count) % count;
      renderActiveItem(activeLightbox);
    }

    function closeLightbox() {
      if (!activeLightbox)
        return;
      const state = activeLightbox;
      activeLightbox = undefined;

      globalThis.removeEventListener('keydown', state.handleKeydown, { capture: true });
      document.documentElement.classList.remove(LIGHTBOX_OPEN_CLASS);
      state.dialog.remove();

      if (state.previousFocus && state.previousFocus.isConnected && typeof state.previousFocus.focus === 'function')
        state.previousFocus.focus({ preventScroll: true });
    }

    function createKbd(text) {
      const kbd = createEl('kbd', LIGHTBOX_CLASS + '-kbd');
      kbd.textContent = text;
      return kbd;
    }

    function trapDialogFocus(event, candidates) {
      const focusables = candidates.filter(function (el) { return !el.hidden; });
      if (focusables.length === 0)
        return;
      const current = document.activeElement;
      const currentIndex = current ? focusables.indexOf(current) : -1;
      const delta = event.shiftKey ? -1 : 1;
      const nextIndex = currentIndex === -1
        ? (event.shiftKey ? focusables.length - 1 : 0)
        : (currentIndex + delta + focusables.length) % focusables.length;

      event.preventDefault();
      event.stopPropagation();
      focusables[nextIndex].focus();
    }

    function openLightbox(items, startIndex, triggerElement) {
      closeLightbox();

      const counterElement = createEl('span', LIGHTBOX_CLASS + '-counter');
      const titleElement = createEl('div', LIGHTBOX_CLASS + '-title');

      const zoomButton = createEl('button', LIGHTBOX_CLASS + '-button ' + LIGHTBOX_CLASS + '-button-icon');
      zoomButton.type = 'button';

      const openLink = createEl('a', LIGHTBOX_CLASS + '-button');
      openLink.target = '_blank';
      openLink.rel = 'noopener noreferrer';
      openLink.setAttribute('aria-label', 'Open image in new tab');
      const openLabel = createEl('span', LIGHTBOX_CLASS + '-open-label');
      openLabel.textContent = 'Open in new tab';
      openLink.append(createIcon('linkExternal'), openLabel);

      const closeButton = createEl('button', LIGHTBOX_CLASS + '-button ' + LIGHTBOX_CLASS + '-button-icon');
      closeButton.type = 'button';
      closeButton.setAttribute('aria-label', 'Close lightbox');
      closeButton.title = 'Close (Esc)';
      closeButton.append(createIcon('close'));

      const imageElement = createEl('img', LIGHTBOX_CLASS + '-image');
      imageElement.draggable = false;

      const stageElement = createEl('div', LIGHTBOX_CLASS + '-stage');
      stageElement.append(imageElement);

      const previousButton = createEl('button', LIGHTBOX_CLASS + '-nav ' + LIGHTBOX_CLASS + '-prev');
      previousButton.type = 'button';
      previousButton.setAttribute('aria-label', 'Previous image');
      previousButton.title = 'Previous (←)';
      previousButton.append(createIcon('chevronLeft', 22));

      const nextButton = createEl('button', LIGHTBOX_CLASS + '-nav ' + LIGHTBOX_CLASS + '-next');
      nextButton.type = 'button';
      nextButton.setAttribute('aria-label', 'Next image');
      nextButton.title = 'Next (→)';
      nextButton.append(createIcon('chevronRight', 22));

      const navigationHintElement = createEl('span', LIGHTBOX_CLASS + '-hint');
      const navText = createEl('span');
      navText.textContent = 'Navigate';
      navigationHintElement.append(createKbd('←'), createKbd('→'), navText);

      const zoomHint = createEl('span', LIGHTBOX_CLASS + '-hint');
      zoomHint.textContent = 'Click image to zoom';

      const closeHint = createEl('span', LIGHTBOX_CLASS + '-hint');
      const closeText = createEl('span');
      closeText.textContent = 'Close';
      closeHint.append(createKbd('Esc'), closeText);

      const meta = createEl('div', LIGHTBOX_CLASS + '-meta');
      meta.append(counterElement, titleElement);

      const actions = createEl('div', LIGHTBOX_CLASS + '-actions');
      actions.append(zoomButton, openLink, closeButton);

      const header = createEl('div', LIGHTBOX_CLASS + '-header');
      header.append(meta, actions);

      const footer = createEl('div', LIGHTBOX_CLASS + '-footer');
      footer.append(navigationHintElement, zoomHint, closeHint);

      const dialog = createEl('div', LIGHTBOX_CLASS);
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', 'Image lightbox');
      dialog.tabIndex = -1;
      dialog.append(header, stageElement, previousButton, nextButton, footer);

      const handleKeydown = function (event) {
        if (!activeLightbox)
          return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeLightbox();
          return;
        }
        if (event.key === 'Tab') {
          trapDialogFocus(event, [zoomButton, openLink, closeButton, previousButton, nextButton]);
          return;
        }
        if (activeLightbox.items.length > 1 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            event.stopPropagation();
            stepLightbox(-1);
          }
          else if (event.key === 'ArrowRight') {
            event.preventDefault();
            event.stopPropagation();
            stepLightbox(1);
          }
        }
      };

      const state = {
        dialog: dialog,
        counterElement: counterElement,
        titleElement: titleElement,
        zoomButton: zoomButton,
        openLink: openLink,
        previousButton: previousButton,
        nextButton: nextButton,
        navigationHintElement: navigationHintElement,
        stageElement: stageElement,
        imageElement: imageElement,
        items: items,
        index: startIndex,
        zoomed: false,
        previousFocus: triggerElement,
        handleKeydown: handleKeydown,
      };

      closeButton.addEventListener('click', closeLightbox);
      previousButton.addEventListener('click', function () { stepLightbox(-1); });
      nextButton.addEventListener('click', function () { stepLightbox(1); });
      zoomButton.addEventListener('click', function () { applyZoomState(state, !state.zoomed); });
      imageElement.addEventListener('click', function (event) {
        event.stopPropagation();
        applyZoomState(state, !state.zoomed);
      });
      stageElement.addEventListener('click', function (event) {
        if (event.target === stageElement)
          closeLightbox();
      });

      document.documentElement.classList.add(LIGHTBOX_OPEN_CLASS);
      activeLightbox = state;
      renderActiveItem(state);

      document.body.append(dialog);
      globalThis.addEventListener('keydown', handleKeydown, { capture: true });

      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(function () {
          dialog.classList.add(LIGHTBOX_CLASS + '-visible');
        });
      }
      else {
        dialog.classList.add(LIGHTBOX_CLASS + '-visible');
      }
      if (typeof dialog.focus === 'function')
        dialog.focus({ preventScroll: true });
    }

    function handleImageClick(event) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
        return;

      const target = event.target;
      if (!target || target.tagName !== 'IMG')
        return;

      const container = target.closest(MARKDOWN_BODY_SELECTOR);
      if (!container || !isEligibleLightboxImage(target, container))
        return;

      const items = collectLightboxItems(container);
      const index = items.findIndex(function (item) { return item.element === target; });
      if (index === -1)
        return;

      event.preventDefault();
      event.stopPropagation();

      const trigger = target.closest('a[href]') || (document.activeElement || undefined);
      openLightbox(items, index, trigger);
    }

    return {
      isLightboxOpen: isLightboxOpen,
      feature: {
        id: 'image-lightbox',
        isEnabled: function (config) {
          return Boolean(config.imageLightbox);
        },
        match: function (url) {
          return PR_OR_ISSUE_PATH_PATTERN.test(url.pathname);
        },
        setup: function () {
          document.documentElement.classList.add(LIGHTBOX_ACTIVE_CLASS);
          document.addEventListener('click', handleImageClick, { capture: true });
          return function () {
            document.removeEventListener('click', handleImageClick, { capture: true });
            document.documentElement.classList.remove(LIGHTBOX_ACTIVE_CLASS);
            closeLightbox();
          };
        },
      },
    };
  }
`
