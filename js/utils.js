import { SCHOOL_YEAR_START, SCHOOL_YEAR_END, SCHOOL_TIME_ZONE } from './config.js';

const _externalScriptPromises = new Map();


/** Return a calendar date as YYYY-MM-DD in the school's timezone (Asia/Manila).
 * Date-only strings are preserved as-is to avoid UTC parsing shifting the day.
 */
export function schoolDateKey(value = new Date()) {
  if (typeof value === 'string') {
    const dateOnly = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) return `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: SCHOOL_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

/** Format a date-only value in the school's timezone without UTC day drift. */
export function schoolDateLabel(value, options = {}) {
  const raw = typeof value === 'string' ? value.trim() : '';
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const date = dateOnly
    ? new Date(`${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T12:00:00+08:00`)
    : value instanceof Date ? value : new Date(value);
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat('en-PH', { ...options, timeZone: SCHOOL_TIME_ZONE }).format(date);
}

/** Return a timestamp's time as HH:mm in the school's timezone. */
export function schoolTimeKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: SCHOOL_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).format(date);
}

export const EXTERNAL_SCRIPTS = Object.freeze({
  // Primary QR path matches the original working application. The loader
  // below provides fallback URLs only when QRCode.js is not already present.
  qrcode: [
    'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js',
    'https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js',
    'https://unpkg.com/qrcodejs@1.0.0/qrcode.min.js'
  ],
  html2canvas: [
    'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
    'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js',
    'https://unpkg.com/html2canvas@1.4.1/dist/html2canvas.min.js'
  ],
  jszip: [
    'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
    'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
    'https://unpkg.com/jszip@3.10.1/dist/jszip.min.js'
  ]
});

function waitForGlobal(globalName, timeoutMs = 8000) {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Global script loading requires a browser environment.'));
  }

  if (!globalName || typeof window[globalName] !== 'undefined') {
    return Promise.resolve(globalName ? window[globalName] : true);
  }

  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (typeof window[globalName] !== 'undefined') {
        resolve(window[globalName]);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        reject(new Error(`${globalName} did not initialize in time.`));
        return;
      }
      window.setTimeout(check, 25);
    };
    check();
  });
}

/**
 * Load a third-party browser script only when a feature needs it.
 * Existing eager script tags are respected, concurrent callers share one
 * promise, and failures are retryable through alternate CDNs.
 */
export function loadExternalScript(src, globalName) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('External scripts require a browser environment.'));
  }

  const sources = Array.isArray(src) ? src.filter(Boolean) : [src].filter(Boolean);
  if (!sources.length) return Promise.reject(new Error('External script URL is required.'));

  if (globalName && typeof window[globalName] !== 'undefined') {
    return Promise.resolve(window[globalName]);
  }

  const key = sources.join('|') + `::${globalName || ''}`;
  const existingPromise = _externalScriptPromises.get(key);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    let lastError = null;

    // The original app loads QRCode.js with a normal deferred script tag.
    // Give that script a chance to finish before creating a duplicate tag.
    if (globalName) {
      try {
        return await waitForGlobal(globalName, 1200);
      } catch (_) {
        // Continue to the fallback loader.
      }
    }

    for (const url of sources) {
      if (globalName && typeof window[globalName] !== 'undefined') {
        return window[globalName];
      }

      try {
        let script = Array.from(document.scripts).find(
          candidate => candidate.dataset.externalScriptSrc === url
        );

        if (!script) {
          script = document.createElement('script');
          script.src = url;
          script.async = true;
          script.dataset.externalScriptSrc = url;
          document.head.appendChild(script);
        }

        await new Promise((resolve, reject) => {
          if (script.dataset.externalScriptLoaded === 'true') {
            resolve();
            return;
          }
          const onLoad = () => {
            script.dataset.externalScriptLoaded = 'true';
            resolve();
          };
          const onError = () => reject(new Error(`Failed to load ${url}`));
          script.addEventListener('load', onLoad, { once: true });
          script.addEventListener('error', onError, { once: true });

          // If the element completed before listeners were attached, check
          // the global directly rather than waiting forever on a past event.
          if (globalName && typeof window[globalName] !== 'undefined') {
            script.dataset.externalScriptLoaded = 'true';
            resolve();
          }
        });

        const value = globalName
          ? await waitForGlobal(globalName, 3000)
          : true;
        return value;
      } catch (error) {
        lastError = error;
      }
    }

    throw lastError || new Error(`Failed to load ${globalName || 'external library'}.`);
  })();

  _externalScriptPromises.set(key, promise);
  promise.catch(() => _externalScriptPromises.delete(key));
  return promise;
}

export const ensureQRCodeLoaded = () =>
  loadExternalScript(EXTERNAL_SCRIPTS.qrcode, 'QRCode');

export const ensureHtml2CanvasLoaded = () =>
  loadExternalScript(EXTERNAL_SCRIPTS.html2canvas, 'html2canvas');

export const ensureJSZipLoaded = () =>
  loadExternalScript(EXTERNAL_SCRIPTS.jszip, 'JSZip');

export function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Creates a debounced function that delays invoking func until after wait milliseconds.
 * @param {Function} func 
 * @param {number} wait 
 * @returns {Function}
 */
export function debounce(func, wait = 300) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

export function compressImageToBlob(file, maxWidth = 500, maxHeight = 500, quality = 0.80) {
  return new Promise((resolve, reject) => {
    // URL.createObjectURL only accepts Blob/File/MediaSource. Some browsers
    // can hand us a string/object when a file input is wrapped by another
    // component, so fail cleanly instead of throwing the native overload error.
    // File objects can come from a different browser realm (iframe / Apps Script
    // sandbox), in which case `file instanceof Blob` can be false even though it
    // is a perfectly valid File. Normalize any Blob-like File before using it.
    if (!file || typeof file.size !== 'number' || typeof file.arrayBuffer !== 'function') {
      reject(new Error('Selected photo is not a valid image file. Please choose the photo again.'));
      return;
    }

    const sourceBlob = (file instanceof Blob)
      ? file
      : new Blob([file], { type: file.type || 'application/octet-stream' });
    const objectUrl = URL.createObjectURL(sourceBlob);
    const img = new Image();

    img.onload = () => {
      try {
        let width = img.width;
        let height = img.height;
        const scale = Math.min(1, maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Canvas rendering is not available in this browser.'));
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(blob => {
          URL.revokeObjectURL(objectUrl);
          if (!blob) {
            reject(new Error('Could not encode image.'));
            return;
          }
          resolve(blob);
        }, 'image/webp', quality);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read image.'));
    };
    img.src = objectUrl;
  });
}

// ════════════════════════════════════════════════════════════════
// Photo URL Resolver — Works with Blob/remote URLs and legacy local paths
// ════════════════════════════════════════════════════════════════

/**
 * Resolve a photo value from the database into a valid image src.
 * Handles URL values written to the Photo column plus legacy local image paths.
 * Empty/null returns ''.
 * 
 * @param {string} photoValue — the raw value from the student record
 * @returns {string} A valid src attribute for an <img> tag, or '' if empty
 */
export function resolvePhotoUrl(photoValue) {
  if (!photoValue) return '';

  // Google Sheets / APIs can occasionally return the photo as an object
  // instead of a plain string. Accept the common URL-shaped fields.
  if (typeof photoValue === 'object') {
    photoValue = photoValue.url || photoValue.href || photoValue.value || '';
  }

  const trimmed = String(photoValue || '').trim();
  if (!trimmed) return '';

  // An inline data URI. Photos captured before the storage migration were
  // canvas-encoded to WebP and written straight into the Photo column, so the
  // records already in Sheets are still data URIs. Dropping this branch — as
  // the Blob migration did — did not merely skip an old format: it blanked the
  // photo of every student enrolled before the switch, on the dashboard, the
  // students grid, the scanner result, the PGP rows and the ID card, while
  // the newer Blob-hosted photos kept working. Both shapes are valid <img>
  // sources and both have to render.
  //
  // Matched strictly — image subtype, then a comma, then a non-empty payload —
  // so a truncated cell cannot put a bare "data:" into an <img src>.
  if (/^data:image\/[\w.+-]+(?:;[^,]*)?,.+$/i.test(trimmed)) {
    return trimmed;
  }

  // Blob URLs are valid browser image sources and are common after local image
  // previews or uploaded files are converted to object URLs.
  if (trimmed.startsWith('blob:')) {
    return trimmed;
  }

  // A full URL (Drive, Vercel Blob, Cloudinary, etc.).
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    // Drive share links are the one shape that cannot go into an <img> as
    // written. Google stopped serving raw bytes from /uc?export=view — it
    // answers an HTML interstitial and wants the viewer's cookies — so a photo
    // saved by the Apps Script Drive path opens fine in a browser tab and is a
    // broken image on the dashboard. Rewrite any Drive link to the lh3 host,
    // which returns the image itself and sets permissive CORS.
    const driveId = trimmed.match(/^https?:\/\/(?:drive|docs)\.google\.com\/(?:file\/d\/|uc\?(?:[^#]*&)?id=|open\?(?:[^#]*&)?id=)([\w-]{10,})/i)
      || trimmed.match(/^https?:\/\/drive\.usercontent\.google\.com\/(?:download|uc)\?(?:[^#]*&)?id=([\w-]{10,})/i);
    if (driveId) return 'https://lh3.googleusercontent.com/d/' + driveId[1];

    return trimmed;
  }

  // A legacy local server path (e.g., "photos/PGP-001.webp")
  // Resolve relative to the app root
  if (trimmed.startsWith('photos/') || trimmed.startsWith('./photos/')) {
    return trimmed;
  }

  // A bare legacy path or filename that actually names an image.
  if (/^[\w./-]+\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(trimmed)) {
    return trimmed;
  }

  // Anything else is not a photo. The Photo column has historically held
  // Apps Script exception text — "Access denied: DriveApp.", "You do not have
  // permission…", "NO PHOTO DATA RECEIVED", and the same in Filipino and
  // Korean — because an older version of the backend wrote its error into the
  // cell. Returning that verbatim put it in an <img src>, so the browser tried
  // to resolve "Access denied:" as a URL scheme and logged
  // ERR_UNKNOWN_URL_SCHEME for every affected student, on every render and in
  // every emailed pass card. Treat it as no photo and fall back to initials.
  return '';
}

/**
 * Check if a photo value represents a valid, displayable image.
 * @param {string} photoValue 
 * @returns {boolean}
 */
export function hasPhoto(photoValue) {
  return !!resolvePhotoUrl(photoValue);
}

/**
 * Convert/upload an image as compact WebP through the Google Apps Script backend.
 * Google Drive stores the file; Google Sheets stores only its public URL.
 *
 * @param {string} studentId — the student's PassID (used as filename)
 * @param {Blob} imageBlob — image bytes to upload
 * @returns {Promise<string>} The saved Blob URL
 */
export async function uploadPhotoLocally(studentId, imageBlob) {
  if (!studentId || !imageBlob || typeof imageBlob.size !== 'number' || typeof imageBlob.arrayBuffer !== 'function') {
    throw new Error('A student ID and image file are required.');
  }
  const webp = imageBlob.type === 'image/webp'
    ? imageBlob
    : await compressImageToBlob(imageBlob, 800, 800, 0.80);
  const base64 = await blobToBase64(webp);
  const { SHEETS_API_URL: endpoint, STORAGE_KEYS } = await import('./config.js');
  // A signed-in upload replaces the student's existing photo file; without a
  // session the backend saves a new, uniquely named file instead.
  let auth = '';
  try { auth = (JSON.parse(localStorage.getItem(STORAGE_KEYS.session) || 'null') || {}).token || ''; } catch (_) { }
  const res = await fetch(endpoint + '?action=uploadPhoto' + (auth ? '&auth=' + encodeURIComponent(auth) : ''), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      studentId: String(studentId),
      base64: base64,
      mimeType: 'image/webp',
      fileName: String(studentId) + '.webp'
    })
  });
  let json = {};
  try { json = await res.json(); } catch (_) {}
  // Apps Script returns the standard API envelope: { success: true, data: { url: ... } }.
  // Accept the legacy top-level url too so both deployed backend versions remain compatible.
  const savedUrl = (json && json.data && json.data.url) || json.url || '';
  if (!res.ok || !json.success || !savedUrl) {
    throw new Error(json.error || (json.data && json.data.error) || `Photo upload failed (HTTP ${res.status}).`);
  }
  console.log(`[PhotoUpload] Saved WebP to Google Drive: ${savedUrl}`);
  return savedUrl;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not prepare the photo for upload.'));
    reader.readAsDataURL(blob);
  });
}

// ════════════════════════════════════════════════════════════════
// Virtual ID Card renderer
//
// The single card design used everywhere a pass is drawn: the Students
// page modal, the PGP "View Pass" preview, the emailed attachment and
// the bulk ZIP export. The layout mirrors id_preview_new.html — a CR80
// portrait card, 315 x 500, purple gradient header with a curved white
// lip, teal accents and a teal footer band.
//
// Everything is inline-styled on purpose: html2canvas rasterises these
// nodes off-screen where no stylesheet applies, and it cannot render
// ::before / ::after, so the header's curved lip is a real element.
// ════════════════════════════════════════════════════════════════

const CARD_FONT = "'Inter','Segoe UI',Roboto,Helvetica,Arial,sans-serif";

// The card is a fixed 315 x 500. Real records carry names up to 39 characters
// and dismissal arrangements past 180, so these two fields scale down and clip
// instead of pushing the QR panel out through the footer.
function fitName(text) {
  const n = text.length;
  if (n <= 22) return { size: 17, maxLines: 2 };
  if (n <= 32) return { size: 15, maxLines: 2 };
  return { size: 13, maxLines: 2 };
}

function fitArrangement(text) {
  const n = text.length;
  if (n <= 55) return { size: 11, maxLines: 2 };
  if (n <= 110) return { size: 9.5, maxLines: 3 };
  return { size: 8.5, maxLines: 3 };
}

// max-height rather than line-clamp: html2canvas rasterises these nodes and
// handles overflow:hidden reliably, but not -webkit-line-clamp.
function clampBox(size, lineHeight, maxLines) {
  return `max-height:${(size * lineHeight * maxLines).toFixed(1)}px;overflow:hidden;`;
}

/**
 * Build the HTML for a student's virtual ID card.
 *
 * @param {Object} student                 mapped student record
 * @param {Object} [options]
 * @param {string} [options.captureId]     id on the card root (html2canvas target)
 * @param {string} [options.qrId]          id of the empty div the QR is drawn into
 * @param {boolean} [options.centered]     centre the card in its container
 * @param {boolean} [options.shadow]       draw the drop shadow (off for exports)
 * @returns {string} HTML string
 */
export function renderVirtualIdCard(student, options = {}) {
  const {
    captureId = 'idcard-capture',
    qrId = 'idcard-qrcode',
    centered = false,
    shadow = false
  } = options;

  const s = student || {};
  const name = String(s.name || 'Unknown');
  const gradeLine = [s.grade, s.section].filter(Boolean).join(' - ');
  const arrangementText = s.arrangements || 'No arrangement specified';
  const nameFit = fitName(name);
  const arrFit = fitArrangement(arrangementText);
  // A long arrangement eats vertical room; shrink the QR panel to pay for it
  // so the Pass ID under the code is never clipped.
  const compact = arrangementText.length > 110;
  // The quiet zone now lives inside the QR raster rather than being faked by
  // the tile's padding. The tile grew to pay for it, so the code itself still
  // measures ~88px across — the size it was before — with 12px of true silent
  // margin around it instead of 6px of ordinary padding.
  const qrBox = compact ? 100 : 116;
  const qrPad = compact ? 9 : 11;

  const photoInner = hasPhoto(s.photo)
    ? `<img src="${escapeHTML(resolvePhotoUrl(s.photo))}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:9px;">`
    : `<div style="width:100%;height:100%;border-radius:9px;background:#f0ebf7;color:#422467;display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:800;letter-spacing:1px;">${escapeHTML(name.replace(/[^A-Za-z]/g, '').substring(0, 2).toUpperCase() || '--')}</div>`;

  const cardStyle = [
    'width:315px',
    'height:500px',
    centered ? 'margin:0 auto' : '',
    'background:#ffffff',
    'border-radius:16px',
    'overflow:hidden',
    shadow ? 'box-shadow:0 24px 48px rgba(0,0,0,0.15),0 8px 16px rgba(0,0,0,0.1)' : '',
    'position:relative',
    'display:flex',
    'flex-direction:column',
    'box-sizing:border-box',
    `font-family:${CARD_FONT}`
  ].filter(Boolean).join(';');

  return `
    <div id="${escapeHTML(captureId)}" data-name="${escapeHTML(name)}" style="${cardStyle};">

      <div style="background:linear-gradient(135deg,#422467 0%,#291244 100%);padding:17px 16px 22px;color:#fff;display:flex;align-items:center;gap:11px;position:relative;flex-shrink:0;">
        <div style="width:40px;height:40px;background:#ffffff;border-radius:10px;padding:4px;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 8px rgba(0,0,0,0.2);flex-shrink:0;box-sizing:border-box;">
          <img src="SISC_logo.webp" alt="Southville International School and Colleges logo" style="width:100%;height:100%;object-fit:contain;" onerror="this.style.display='none'">
        </div>
        <div style="flex:1;min-width:0;">
          <div style="font-size:13px;font-weight:900;letter-spacing:0.2px;line-height:1.1;text-transform:uppercase;">Southville International School and Colleges</div>
          <div style="font-size:8.5px;font-weight:500;color:rgba(255,255,255,0.8);margin-top:3px;line-height:1.35;letter-spacing:0.1px;">1281 Tropical Ave Cor. Luxembourg St.<br>BF International, Las Pi&ntilde;as City</div>
        </div>
        <div style="position:absolute;bottom:-1px;left:0;right:0;height:20px;background:#ffffff;border-radius:20px 20px 0 0;"></div>
      </div>

      <div style="padding:0 16px;background:#ffffff;flex:1;display:flex;flex-direction:column;position:relative;z-index:1;min-height:0;overflow:hidden;">

        <div style="text-align:center;font-size:10px;color:#00c9b1;font-weight:900;text-transform:uppercase;letter-spacing:2.5px;line-height:1.2;margin-bottom:10px;">Permanent Gate Pass</div>

        <div style="display:flex;gap:13px;align-items:center;margin-bottom:10px;">
          <div style="width:76px;height:76px;border-radius:14px;border:3px solid #00c9b1;padding:2px;background:#fff;box-shadow:0 6px 12px rgba(0,201,177,0.2);flex-shrink:0;box-sizing:border-box;">${photoInner}</div>
          <div style="flex:1;min-width:0;">
            <div style="font-size:${nameFit.size}px;font-weight:800;color:#1a1a2e;line-height:1.2;letter-spacing:-0.2px;margin-bottom:5px;${clampBox(nameFit.size, 1.2, nameFit.maxLines)}">${escapeHTML(name)}</div>
            <div style="font-size:10px;color:#6b7280;font-weight:600;line-height:1.2;margin-bottom:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">ID: <span style="color:#422467;font-weight:800;font-size:12px;letter-spacing:0.2px;font-variant-numeric:tabular-nums;">${escapeHTML(s.studid || s.id || '—')}</span></div>
            ${gradeLine ? `<div style="display:inline-block;max-width:100%;background:#42246714;color:#422467;padding:3px 9px;border-radius:6px;font-size:10px;font-weight:800;line-height:1.35;letter-spacing:0.2px;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHTML(gradeLine)}</div>` : ''}
          </div>
        </div>

        <div style="background:linear-gradient(90deg,#3EEB26 0%,#3EEB26 100%);border-radius:8px;padding:9px 10px;text-align:center;margin-bottom:9px;border:1px solid rgba(234,179,8,0.5);box-sizing:border-box;">
          <div style="font-size:${arrFit.size}px;font-weight:800;color:#854d0e;line-height:1.3;letter-spacing:0.1px;word-break:break-word;${clampBox(arrFit.size, 1.3, arrFit.maxLines)}">${escapeHTML(arrangementText)}</div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 12px;background:#f8fafc;border-radius:8px;border:1px solid #e2e8f0;margin-bottom:10px;box-sizing:border-box;">
          <div style="font-size:9px;text-transform:uppercase;color:#64748b;font-weight:800;letter-spacing:0.5px;line-height:1.2;flex-shrink:0;">Authorized Gate</div>
          <div style="font-size:11.5px;font-weight:800;color:#422467;text-align:right;line-height:1.25;min-width:0;word-break:break-word;">${escapeHTML(s.preferredGate || 'Any authorized gate')}</div>
        </div>

        <div style="background:#f8fafc;border-radius:12px;padding:${qrPad}px;display:flex;flex-direction:column;align-items:center;border:1px dashed #cbd5e1;margin-top:auto;margin-bottom:${compact ? 8 : 10}px;flex-shrink:0;box-sizing:border-box;">
          <div style="font-size:9px;color:#64748b;text-transform:uppercase;font-weight:800;line-height:1.2;margin-bottom:${compact ? 6 : 7}px;letter-spacing:1px;">Scan to Verify</div>
          <div id="${escapeHTML(qrId)}" data-qr-size="${qrBox - 4}" style="width:${qrBox}px;height:${qrBox}px;background:#fff;padding:2px;border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,0.05);box-sizing:border-box;display:flex;align-items:center;justify-content:center;"></div>
          <div style="max-width:100%;font-size:${compact ? 12 : 13}px;font-weight:900;font-family:'Courier New',Courier,monospace;color:#422467;line-height:1.25;margin-top:${compact ? 6 : 7}px;letter-spacing:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHTML(passCardQRPayload(s).split('|')[0] || '—')}</div>
        </div>
      </div>

      <div style="background:#481F59;padding:9px 10px;text-align:center;color:#F5F5F5;font-size:9px;font-weight:800;letter-spacing:0.6px;line-height:1.2;flex-shrink:0;">A.Y. ${SCHOOL_YEAR_START}-${SCHOOL_YEAR_END} &bull; VALID UNTIL JULY ${SCHOOL_YEAR_END}</div>
    </div>`;
}

/**
 * The payload a pass card's QR encodes: "<PassID>|<QRToken>".
 * Falls back to the bare id for records issued before tokens existed.
 * @param {Object} student
 * @returns {string}
 */
export function passCardQRPayload(student) {
  const s = student || {};
  // The same fallback chain on both branches. The tokened branch used to read
  // `s.pgp || ''`, so a record whose PassID cell is blank produced "|TOKEN":
  // the scanner split that into an empty id and answered "Student not found"
  // for every scan of that card, forever. Fall back the way the bare-id branch
  // always has, and only then append the token.
  const id = s.pgp || s.studid || s.id || '';
  if (!id) return 'N/A';
  return s.qrToken ? `${id}|${s.qrToken}` : id;
}

// The spec's minimum silent margin. qrcode.js draws none at all, and the
// card only offered ~2 modules of white padding around the code.
const QR_QUIET_ZONE = 4;

// Backing-store resolution for the QR raster. The card shows the code at
// ~110 CSS px but html2canvas exports it at scale 2-3, and printed cards get
// read by cheap CCD scanners, so the pixels have to exist up front.
const QR_RENDER_PX = 960;

/**
 * Draw `text` as a QR code into `container`, sized to `size` CSS pixels.
 *
 * qrcode.js sizes its canvas backing store to the *display* size and fills
 * each module with a fractional-pixel fillRect. At a pass card's scale that
 * was 2.5-3.5 px per module with every module edge anti-aliased to grey, and
 * html2canvas then upscaled that raster 2-3x for the emailed and downloaded
 * card. It also draws no quiet zone at all, though the spec requires four
 * modules of silent margin, and callers were passing a tinted colorLight that
 * narrowed the black/white gap a scanner binarises against.
 *
 * So we let the library compute the matrix and rasterise it ourselves: an
 * integer module size at high resolution, pure black on pure white, with the
 * quiet zone drawn in. Every module lands on whole pixels, nothing is
 * anti-aliased, and an export downsamples a crisp source instead of
 * magnifying a blurred one.
 *
 * @param {HTMLElement} container  emptied, then given the code
 * @param {string} text            the payload to encode
 * @param {number} size            display size in CSS pixels
 * @returns {boolean} true if a QR image was drawn
 */
export function renderQRCodeInto(container, text, size) {
  if (!container) return false;
  container.innerHTML = '';   // re-rendering must not stack QR codes

  if (typeof window === 'undefined' || typeof window.QRCode !== 'function') return false;

  // Build in a detached node: on the fallback path we move the library's own
  // canvas across, so a half-drawn code is never shown.
  const scratch = document.createElement('div');
  const qr = new window.QRCode(scratch, {
    text,
    width: size,
    height: size,
    colorDark: '#000000',     // pure black on pure white: widest
    colorLight: '#ffffff',    // binarisation margin a scanner can get
    correctLevel: window.QRCode.CorrectLevel.H
  });

  const model = qr && qr._oQRCode;
  if (model && typeof model.getModuleCount === 'function') {
    const count = model.getModuleCount();
    const span = count + QR_QUIET_ZONE * 2;
    const modulePx = Math.max(1, Math.floor(QR_RENDER_PX / span));
    const canvasPx = modulePx * span;

    const canvas = document.createElement('canvas');
    canvas.width = canvasPx;
    canvas.height = canvasPx;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    canvas.style.display = 'block';

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasPx, canvasPx);
    ctx.fillStyle = '#000000';
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (!model.isDark(row, col)) continue;
        ctx.fillRect(
          (col + QR_QUIET_ZONE) * modulePx,
          (row + QR_QUIET_ZONE) * modulePx,
          modulePx,
          modulePx
        );
      }
    }

    container.appendChild(canvas);
    return true;
  }

  // Library internals moved: fall back to whatever it drew itself.
  while (scratch.firstChild) container.appendChild(scratch.firstChild);
  return true;
}

/**
 * Draw the QR code into the placeholder produced by renderVirtualIdCard().
 * Safe when the element is gone or the QR library never loaded.
 *
 * Codes carrying a QR token are 29x29 modules where tokenless ones are 25x25,
 * so under the old renderer the tokened cards crossed the readability floor
 * first — which is why only *some* passes failed at the gate.
 *
 * @param {string} containerId  the id passed as options.qrId
 * @param {Object} student
 * @returns {boolean} true if a QR image was drawn
 */
export function renderVirtualIdCardQR(containerId, student) {
  const container = document.getElementById(containerId);
  if (!container) return false;

  const qrPayload = passCardQRPayload(student);

  if (typeof window !== 'undefined' && typeof window.QRCode === 'function') {
    try {
      // The card tells us how big it can afford; default to the roomy size.
      const size = parseInt(container.dataset.qrSize, 10) || 112;
      if (renderQRCodeInto(container, qrPayload, size)) return true;
    } catch (err) {
      console.error('[IdCard] Failed to render QR code:', err);
    }
  }

  // No QR library: show the payload so the card is still usable.
  container.textContent = qrPayload;
  container.style.fontSize = '9px';
  container.style.wordBreak = 'break-all';
  container.style.textAlign = 'center';
  return false;
}

// ── Aliases ─────────────────────────────────────────────────────
// PGPController imports these names. They render the same card, so the
// emailed attachment and the on-screen preview can never drift apart.
export const renderPassCard = renderVirtualIdCard;
export const renderPassCardQR = renderVirtualIdCardQR;

export function waitForImages(root, timeout = 5000) {
  if (!root) return Promise.resolve();
  const images = Array.from(root.querySelectorAll('img'));
  if (!images.length) return Promise.resolve();
  return Promise.all(images.map(img => {
    if (img.complete) return Promise.resolve();
    return new Promise(resolve => {
      const timer = setTimeout(resolve, timeout);
      img.addEventListener('load', () => { clearTimeout(timer); resolve(); }, { once: true });
      img.addEventListener('error', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
  }));
}

// ════════════════════════════════════════════════════════════════
// PGP ID Generator — Format: {YY}{S}{GG}-{NNN}
// Example: 26A07-001 = Year 2026, Section starting with "A", Grade 7, student #001
// ════════════════════════════════════════════════════════════════

/**
 * Current school year prefix (first 2 digits of the starting year).
 * The prefix is derived from SCHOOL_YEAR_START in js/config.js.
 */
export const CURRENT_SCHOOL_YEAR = String(SCHOOL_YEAR_START).slice(-2);

/**
 * Extract a 2-character grade code from a grade string.
 * "Grade 7" → "07", "Grade 10" → "10", "Grade 12" → "12"
 * "Pre-school" → "PS", "College" → "CO"
 * Unknown → "XX"
 */
export function gradeToCode(gradeStr) {
  if (!gradeStr) return 'XX';
  const trimmed = gradeStr.trim();
  const lower = trimmed.toLowerCase();

  // Special IB grades first
  if (lower.includes('ib1')) return 'B1';
  if (lower.includes('ib2')) return 'B2';

  // Special grade levels
  if (lower.includes('pre-school') || lower.includes('preschool') || lower.includes('kinder')) return 'PS';
  if (lower.includes('college')) return 'CO';

  // Match "Grade N" or "N" patterns
  const match = trimmed.match(/(\d+)/);
  if (match) {
    return match[1].padStart(2, '0'); // "7" → "07", "10" → "10"
  }

  return 'XX';
}

/**
 * Extract a section code letter from a section name.
 * Uses the first uppercase letter of the section name.
 * "Diligence" → "D", "Integrity" → "I", "" → "X"
 */
export function sectionToCode(sectionStr) {
  if (!sectionStr || typeof sectionStr !== 'string') return 'XXX';
  const trimmed = sectionStr.trim();
  if (!trimmed) return 'XXX';
  
  // Extract up to 3 alphabetical characters for a robust abbreviation
  const letters = trimmed.replace(/[^A-Za-z]/g, '').toUpperCase();
  return (letters + 'XXX').substring(0, 3);
}

/**
 * Generate a unique PGP ID in the format: {YY}{S}{GG}-{NNN}
 * 
 * @param {string} grade - The grade level string (e.g., "Grade 7", "Grade 10")
 * @param {string} section - The section name (e.g., "Diligence", "A")
 * @param {Array} existingStudents - Array of existing student objects to check for duplicates
 * @param {string} [schoolYear] - Optional override for the year prefix (default: CURRENT_SCHOOL_YEAR)
 * @returns {string} A unique PGP ID like "26D07-001"
 */
export function generatePGP(grade, section, existingStudents, schoolYear) {
  const yy = schoolYear || CURRENT_SCHOOL_YEAR;
  const sCode = sectionToCode(section);
  const gCode = gradeToCode(grade);
  const prefix = `${yy}${sCode}${gCode}`; // e.g., "26A07"

  // Find the highest existing number for this prefix
  const existingNumbers = (existingStudents || [])
    .filter(s => s.pgp && s.pgp.startsWith(prefix + '-'))
    .map(s => {
      const parts = s.pgp.split('-');
      return parseInt(parts[1], 10);
    })
    .filter(n => !isNaN(n));

  const nextNumber = existingNumbers.length > 0
    ? Math.max(...existingNumbers) + 1
    : 1; // Start from 001

  if (nextNumber > 999) {
    throw new Error(`PGP capacity exceeded for prefix "${prefix}". Max 999 students per section per grade per year.`);
  }

  return `${prefix}-${String(nextNumber).padStart(3, '0')}`;
  // Result: "26A07-001", "26A07-002", etc.
}

/**
 * Generate a random alphanumeric token for secure QR codes.
 *
 * Same alphabet and same default length as before — only the source of
 * randomness changed. This token is the one thing that separates a genuine
 * pass QR from a photograph or reprint of the Pass ID, and Math.random is a
 * predictable PRNG: seeing a handful of issued tokens can be enough to
 * predict the next. crypto.getRandomValues is available in every browser
 * this app supports, over plain HTTP as well as HTTPS.
 *
 * @param {number} [length=8]
 * @returns {string}
 */
export function generateQRToken(length = 8) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const rng = (typeof crypto !== 'undefined' && crypto.getRandomValues)
    ? crypto
    : null;

  if (!rng) {
    // Nothing better available — keep issuing a token rather than throwing.
    console.warn('[utils] crypto.getRandomValues unavailable; QR token quality is reduced.');
    let fallback = '';
    for (let i = 0; i < length; i++) {
      fallback += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return fallback;
  }

  // 252 is the largest multiple of 36 below 256. Discarding the values above
  // it keeps every character equally likely instead of favouring the first
  // four of the alphabet.
  const limit = Math.floor(256 / chars.length) * chars.length;
  let token = '';
  while (token.length < length) {
    const bytes = new Uint8Array(length);
    rng.getRandomValues(bytes);
    for (let i = 0; i < bytes.length && token.length < length; i++) {
      if (bytes[i] < limit) token += chars.charAt(bytes[i] % chars.length);
    }
  }
  return token;
}

// ════════════════════════════════════════════════════════════════
// Pagination UI Helper
// ════════════════════════════════════════════════════════════════
export function generatePaginationHTML(pagination, totalItems) {
  const safePagination = pagination || {};
  const pageSize = Number.isFinite(safePagination.limit) && safePagination.limit > 0 ? safePagination.limit : 10;
  const currentPage = Number.isFinite(safePagination.page) && safePagination.page > 0 ? safePagination.page : 1;
  const maxPage = Math.max(1, Math.ceil(totalItems / pageSize));
  // bindPaginationEvents reads this to know whether a next page exists.
  safePagination.totalItems = totalItems;
  const safePage = Math.min(currentPage, maxPage);
  const start = (safePage - 1) * pageSize;
  const end = Math.min(start + pageSize, totalItems);

  let infoText = totalItems === 0 ? 'No records found' : `Showing ${start + 1} to ${end} of ${totalItems}`;

  let pageButtons = '';
  let startPage = Math.max(1, safePage - 2);
  let endPage = Math.min(maxPage, startPage + 4);
  if (endPage - startPage < 4) {
    startPage = Math.max(1, endPage - 4);
  }

  if (startPage > 1) {
    pageButtons += `<button class="page-num" data-page="1">1</button>`;
    if (startPage > 2) pageButtons += `<span class="page-ellipsis">...</span>`;
  }

  for (let i = startPage; i <= endPage; i++) {
    pageButtons += `<button class="page-num ${i === safePage ? 'active' : ''}" ${i === safePage ? 'aria-current="page"' : ''} aria-label="Page ${i}" data-page="${i}">${i}</button>`;
  }

  if (endPage < maxPage) {
    if (endPage < maxPage - 1) pageButtons += `<span class="page-ellipsis">...</span>`;
    pageButtons += `<button class="page-num" data-page="${maxPage}">${maxPage}</button>`;
  }

  return `
    <div class="pagination-info">${infoText}</div>
    <div class="pagination-controls">
      <button class="page-nav" id="btn-page-prev" ${safePage === 1 ? 'disabled' : ''}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:2px;"><polyline points="15 18 9 12 15 6"></polyline></svg> Prev
      </button>
      ${pageButtons}
      <button class="page-nav" id="btn-page-next" ${safePage === maxPage ? 'disabled' : ''}>
        Next <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-left:2px;"><polyline points="9 18 15 12 9 6"></polyline></svg>
      </button>
    </div>
  `;
}

export function bindPaginationEvents(container, pagination, updateCallback) {
  if (!container || !pagination || typeof updateCallback !== 'function') return;
  const prevBtn = container.querySelector('#btn-page-prev');
  const nextBtn = container.querySelector('#btn-page-next');
  const pageNums = container.querySelectorAll('.page-num');

  if (prevBtn) prevBtn.addEventListener('click', () => {
    if (pagination.page > 1) {
      pagination.page -= 1;
      updateCallback();
    }
  });
  if (nextBtn) nextBtn.addEventListener('click', () => {
    const maxPage = Math.max(1, Math.ceil((Number(pagination.totalItems) || 0) / (Number(pagination.limit) || 10)));
    if (pagination.page < maxPage) {
      pagination.page += 1;
      updateCallback();
    }
  });
  pageNums.forEach(btn => {
    btn.addEventListener('click', (e) => {
      const nextPage = parseInt(e.currentTarget.dataset.page, 10);
      if (Number.isFinite(nextPage) && nextPage > 0) {
        pagination.page = nextPage;
        updateCallback();
      }
    });
  });
}

