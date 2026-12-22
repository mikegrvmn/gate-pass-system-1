import Icons from '../icons.js';
import { escapeHTML, resolvePhotoUrl, hasPhoto, schoolDateKey, schoolTimeKey } from '../utils.js';
import { ROLE_PERMISSIONS, SCHOOL_YEAR_LABEL, SCHOOL_TIME_ZONE } from '../config.js';

export default class DashboardView {
  static render(model) {
    const students = model.students || [];
    const logs = model.exitLogs || [];
    const user = model.currentUser;
    const canOpen = page => (ROLE_PERMISSIONS[user && user.role] || []).includes(page);

    // ── Date & time calculations ──────────────────────────
    const now = new Date();
    const today = schoolDateKey(now);
    const todayLogs = logs.filter(l => l.timestamp && schoolDateKey(l.timestamp) === today);
    const todayGranted = todayLogs.filter(l => l.result !== 'denied').length;
    const todayDenied = todayLogs.filter(l => l.result === 'denied').length;

    // Yesterday's total, for context next to today's
    // Anchor at noon in Manila before subtracting a day to avoid local-timezone drift.
    const yesterday = new Date(`${today}T12:00:00+08:00`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const yesterdayStr = schoolDateKey(yesterday);
    const yesterdayExits = logs.filter(l => l.timestamp && l.result !== 'denied' && schoolDateKey(l.timestamp) === yesterdayStr).length;

    // General stats
    const totalStudents = students.length;
    const activePGP = students.filter(s => s.status === 'active').length;

    // Greeting based on time of day
    const hour = Number(schoolTimeKey(now).slice(0, 2));
    const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const userName = user ? user.name : 'User';
    const roleText = String(user && user.role || '');
    const userRole = roleText ? roleText.charAt(0).toUpperCase() + roleText.slice(1) : '';

    // Grade breakdown from today's logs
    const gradeBreakdown = {};
    todayLogs.filter(l => l.result !== 'denied').forEach(log => {
      const student = model.getStudentByPassId(log.studentId) || model.getStudentByStudId(log.studentId);
      const grade = student ? (student.grade || 'Unknown') : 'Unknown';
      gradeBreakdown[grade] = (gradeBreakdown[grade] || 0) + 1;
    });
    const sortedGrades = Object.entries(gradeBreakdown).sort((a, b) => b[1] - a[1]);
    const maxGradeCount = sortedGrades.length > 0 ? sortedGrades[0][1] : 1;

    // System health
    const lastSyncAgo = model.lastSyncTime ? this.timeAgo(model.lastSyncTime) : 'Never';
    const offlineQueue = model.writeQueue ? model.writeQueue.length : 0;

    // A stat card links to its page only for roles that can open that page.
    const statCard = (page, body) => canOpen(page)
      ? `<a class="stat dash-stat-link" href="#${page}" data-nav="${page}">${body}</a>`
      : `<div class="stat">${body}</div>`;

    const quickActions = [
      { page: 'scanner', id: 'dash-btn-scan', icon: 'scan-line', label: 'Gate Scanner', css: 'dash-action-primary' },
      { page: 'students', id: 'dash-btn-enroll', icon: 'plus', label: 'Enroll Student', css: 'dash-action-teal' },
      { page: 'logs', id: 'dash-btn-quick-logs', icon: 'file-text', label: 'Exit Logs', css: '' },
      { page: 'reports', id: 'dash-btn-reports', icon: 'bar-chart', label: 'Reports', css: '' }
    ].filter(action => canOpen(action.page));

    return `
      <!-- ── Greeting Banner ──────────────────────────────── -->
      <div class="dash-greeting">
        <div class="dash-greeting-left">
          <div class="dash-greeting-text">${greeting}, <strong>${escapeHTML(userName)}</strong></div>
          <div class="dash-greeting-meta">
            <span class="badge b-info" style="font-size:10px;padding:1px 8px;">${escapeHTML(userRole)}</span>
            <span class="dash-greeting-date" id="dash-live-date">${now.toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: SCHOOL_TIME_ZONE })}</span>
            <span class="dash-greeting-time" id="dash-live-time">${now.toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: SCHOOL_TIME_ZONE })}</span>
          </div>
        </div>
        <div class="dash-greeting-right">${Icons['layout-grid'](28)}</div>
      </div>

      <!-- ── Stat Cards (clickable) ───────────────────────── -->
      <div class="stats-row">
        ${statCard('pgp', `
          <div class="stat-icon">${Icons['shield-check'](20)}</div>
          <div class="stat-val" style="color:var(--accent-d);">${activePGP}</div>
          <div class="stat-lbl">Active PGP Passes</div>
          <div class="stat-sub">Valid for ${SCHOOL_YEAR_LABEL}</div>
        `)}
        ${statCard('students', `
          <div class="stat-icon">${Icons['users'](20)}</div>
          <div class="stat-val" style="color:var(--primary);">${totalStudents}</div>
          <div class="stat-lbl">Enrolled Students</div>
          <div class="stat-sub">Registered in system</div>
        `)}
        ${statCard('logs', `
          <div class="stat-icon">${Icons['door-open'](20)}</div>
          <div class="stat-val" style="color:var(--green);">${todayGranted}</div>
          <div class="stat-lbl">Today's Exits</div>
          <div class="stat-sub">${yesterdayExits} yesterday</div>
        `)}
        ${statCard('logs', `
          <div class="stat-icon">${Icons['x-circle'](20)}</div>
          <div class="stat-val" style="color:var(--red);">${todayDenied}</div>
          <div class="stat-lbl">Denied Today</div>
          <div class="stat-sub">${todayDenied === 0 ? 'No denied attempts' : `${todayDenied} blocked scan${todayDenied !== 1 ? 's' : ''}`}</div>
        `)}
      </div>

      <!-- ── Main Content Grid ────────────────────────────── -->
      <div class="grid-2">
        <!-- Left: Activity Feed -->
        <div class="card">
          <div class="card-head">
            <div>
              <div class="card-title">Today's Exit Activity</div>
              <div class="card-sub">Real-time gate scans</div>
            </div>
            <button class="btn btn-ghost btn-sm" id="dash-btn-logs">View All</button>
          </div>
          <div class="dash-summary-row">
            <div class="dash-summary-item dash-summary-granted">
              ${Icons['check-circle'](14)}
              <span>${todayGranted} Granted</span>
            </div>
            <div class="dash-summary-item dash-summary-denied">
              ${Icons['x-circle'](14)}
              <span>${todayDenied} Denied</span>
            </div>
            <div class="dash-summary-item">
              ${Icons['clock'](14)}
              <span>${todayLogs.length} Total</span>
            </div>
          </div>
          <div class="dash-activity-feed">
            ${this.renderActivityFeed(todayLogs, model)}
          </div>
        </div>

        <!-- Right: Quick Actions + System Health + Grade Breakdown -->
        <div style="display:flex;flex-direction:column;gap:14px;">
          <!-- Quick Actions -->
          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">Quick Actions</div>
                <div class="card-sub">Common tasks</div>
              </div>
            </div>
            <div class="card-body">
              <div class="dash-actions-grid">
                ${quickActions.map(action => `
                <button class="dash-action-btn ${action.css}" id="${action.id}">
                  ${Icons[action.icon](20)}
                  <span>${action.label}</span>
                </button>`).join('')}
              </div>
            </div>
          </div>

          <!-- System Health -->
          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">System Health</div>
                <div class="card-sub">Infrastructure status</div>
              </div>
              ${Icons['info'](18)}
            </div>
            <div class="card-body">
              <div class="dash-health-grid">
                <div class="dash-health-item">
                  <div class="dash-health-label">Last Sync</div>
                  <div class="dash-health-value" id="dash-health-sync">${lastSyncAgo}</div>
                </div>
                <div class="dash-health-item">
                  <div class="dash-health-label">Connection</div>
                  <div class="dash-health-value">
                    <span class="badge ${model.isOnline ? 'b-active' : 'b-denied'}" style="font-size:10px;">${model.isOnline ? 'Online' : 'Offline'}</span>
                  </div>
                </div>
                <div class="dash-health-item">
                  <div class="dash-health-label">Offline Queue</div>
                  <div class="dash-health-value">${offlineQueue === 0
                    ? '<span style="color:var(--green);">Clear</span>'
                    : `<span style="color:var(--orange);font-weight:700;">${offlineQueue} pending</span>`}</div>
                </div>
                <div class="dash-health-item">
                  <div class="dash-health-label">Students Loaded</div>
                  <div class="dash-health-value">${totalStudents}</div>
                </div>
              </div>
            </div>
          </div>

          <!-- Exits by Grade (only if exits exist today) -->
          ${sortedGrades.length > 0 ? `
          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">Exits by Grade</div>
                <div class="card-sub">Today's breakdown</div>
              </div>
              ${Icons['bar-chart'](18)}
            </div>
            <div class="card-body">
              ${sortedGrades.slice(0, 6).map(([grade, count]) => `
                <div class="dash-grade-bar">
                  <div class="dash-grade-label">${escapeHTML(grade)}</div>
                  <div class="dash-grade-track">
                    <div class="dash-grade-fill" style="width:${Math.round((count / maxGradeCount) * 100)}%;"></div>
                  </div>
                  <div class="dash-grade-count">${count}</div>
                </div>
              `).join('')}
            </div>
          </div>` : ''}
        </div>
      </div>
    `;
  }

  // ── Activity Feed Rows (proper CSS classes, no inline styles) ──
  static renderActivityFeed(logs, model) {
    if (!logs || logs.length === 0) {
      return `
        <div class="empty" style="padding:32px;">
          <div class="empty-icon">${Icons['clock'](36)}</div>
          <div class="empty-title">No exits today</div>
          <div class="empty-sub">Gate scans will appear here in real time</div>
        </div>
      `;
    }

    const recentLogs = logs.slice(0, 15);

    return recentLogs.map(log => {
      const student = model.getStudentByPassId(log.studentId) || model.getStudentByStudId(log.studentId);
      const sName = student ? escapeHTML(student.name) : 'Unknown Student';
      const sGrade = student ? escapeHTML(student.fullSection || student.grade) : 'Unknown Grade';
      const isDenied = log.result === 'denied';
      const timeStr = new Date(log.timestamp).toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit', timeZone: SCHOOL_TIME_ZONE });
      const initials = sName !== 'Unknown Student' ? sName.substring(0, 2).toUpperCase() : '??';

      return `
        <div class="dash-activity-row${isDenied ? ' dash-activity-denied' : ''}">
          <div class="dash-activity-avatar${isDenied ? ' denied' : ''}">
            ${student && hasPhoto(student.photo)
              ? `<img src="${escapeHTML(resolvePhotoUrl(student.photo))}" loading="lazy" decoding="async" alt="${sName}">`
              : initials}
          </div>
          <div class="dash-activity-info">
            <div class="dash-activity-name">${sName}</div>
            <div class="dash-activity-meta">${sGrade} · ${log.gate || 'Gate 1'}</div>
          </div>
          <div class="dash-activity-status">
            <span class="badge ${isDenied ? 'b-denied' : 'b-active'}">${isDenied ? 'Denied' : 'Granted'}</span>
            <div class="dash-activity-time">${timeStr}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  // ── Helper: human-readable time ago ─────────────────────
  static timeAgo(timestamp) {
    const secs = Math.floor((Date.now() - timestamp) / 1000);
    if (secs < 5) return 'Just now';
    if (secs < 60) return `${secs}s ago`;
    if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
    if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
    return `${Math.floor(secs / 86400)}d ago`;
  }
}
