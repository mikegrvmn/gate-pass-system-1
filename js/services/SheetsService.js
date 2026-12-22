import { SHEETS_API_URL as API_URL, STORAGE_KEYS } from '../config.js';

// ════════════════════════════════════════════════════════════════
// SheetsService — Google Sheets API Wrapper
// All network calls to the Apps Script Web App go through here.
// The endpoint itself lives in js/config.js (single source of truth).
// ════════════════════════════════════════════════════════════════

export default class SheetsService {

  // ── Session token ─────────────────────────────────────────
  // Issued by the Apps Script login action and kept in the session profile.
  // The backend refuses every non-public action without it.
  static authToken() {
    try {
      const session = JSON.parse(localStorage.getItem(STORAGE_KEYS.session) || 'null');
      return (session && typeof session.token === 'string') ? session.token : '';
    } catch (_) {
      return '';
    }
  }

  // Headers for the Vercel email functions, which verify the same token.
  static authHeaders() {
    const token = this.authToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  // The backend answered "no valid session": tell the app shell to sign out,
  // and throw so the caller does not treat the call as done.
  static checkAuth(json) {
    if (json && json.authRequired) {
      window.dispatchEvent(new CustomEvent('pgp:auth-required'));
      const error = new Error(json.error || 'Your session has expired. Please log in again.');
      error.authRequired = true;
      throw error;
    }
  }

  static async login(username, password) {
    return this.post('login', { username, password });
  }

  // ── Generic GET request ───────────────────────────────────
  static async get(action, params = {}) {
    const token = this.authToken();
    const query = new URLSearchParams({ action, ...params, ...(token ? { auth: token } : {}), _t: Date.now() }).toString();
    const url = `${API_URL}?${query}`;
    const maxAttempts = 3;
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timeoutMs = 45000;
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await fetch(url, {
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: controller.signal
        });

        if (!res.ok) {
          const retryable = [408, 425, 429, 500, 502, 503, 504].includes(res.status);
          const error = new Error(`Sheets API returned HTTP ${res.status}`);
          lastError = error;
          if (!retryable || attempt === maxAttempts) throw error;
        } else {
          let json;
          try {
            json = await res.json();
          } catch (_) {
            throw new Error('Sheets API returned a non-JSON response (check the Web App deployment).');
          }
          this.checkAuth(json);
          if (!json.success) throw new Error(json.error || 'API error');
          return json.data;
        }
      } catch (err) {
        lastError = err;
        const retryableNetwork = !err || err.name === 'AbortError' || err instanceof TypeError;
        if (!retryableNetwork || attempt === maxAttempts) {
          if (err && err.name === 'AbortError') {
            throw new Error(`Sheets API request timed out after ${timeoutMs / 1000} seconds.`);
          }
          throw err;
        }
      } finally {
        clearTimeout(timeoutId);
      }

      // Short exponential backoff prevents a transient Apps Script/network
      // failure from becoming a permanent-looking sync failure.
      await new Promise(resolve => setTimeout(resolve, 600 * Math.pow(2, attempt - 1)));
    }

    throw lastError || new Error('Sheets API request failed.');
  }

  static async post(action, body = {}) {
    const token = action === 'login' ? '' : this.authToken();
    const url = `${API_URL}?action=${encodeURIComponent(action)}${token ? `&auth=${encodeURIComponent(token)}` : ''}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`Sheets API returned HTTP ${res.status}`);
      let json;
      try {
        json = await res.json();
      } catch (_) {
        throw new Error('Sheets API returned a non-JSON response (check the Web App deployment).');
      }
      this.checkAuth(json);
      if (!json.success) throw new Error(json.error || 'API error');
      return json.data;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Sheets API request timed out after 30 seconds.');
      }
      console.error('Sheets API POST Error:', err);
      // Note: Callers handle errors with toast notifications — no alert() needed
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // ── Bulk fetch (single network call for ALL data) ─────────
  static async getAll() {
    if (this._getAllPromise) return this._getAllPromise;
    this._getAllPromise = this.get('getAll').finally(() => { this._getAllPromise = null; });
    return this._getAllPromise;
  }

  // ── Students ──────────────────────────────────────────────
  static async getStudents() { return this.get('getStudents'); }

  static async addStudent(student) {
    return this.post('addStudent', student);
  }

  static async updateStudentStatus(id, status) {
    return this.post('updateStudentStatus', { id, status });
  }

  static async updateStudent(student) {
    return this.post('updateStudent', student);
  }

  static async removeStudent(id) {
    return this.post('removeStudent', { id });
  }

  // ── Scan Logs ─────────────────────────────────────────────
  static async getLogs() { return this.get('getLogs'); }

  static async addLog(logEntry) {
    return this.post('addLog', logEntry);
  }

  // ── Users ─────────────────────────────────────────────────
  static async getUsers() { return this.get('getUsers'); }

  // ── Gates ─────────────────────────────────────────────────
  static async getGates() { return this.get('getGates'); }

  static async addGate(gate) {
    return this.post('addGate', gate);
  }

  static async updateGate(gate) {
    return this.post('updateGate', gate);
  }

  static async removeGate(id) {
    return this.post('removeGate', { id });
  }
}
