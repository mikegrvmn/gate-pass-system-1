import Icons from '../icons.js';
import { escapeHTML, schoolDateKey, schoolTimeKey } from '../utils.js';
import { SCHOOL_TIME_ZONE } from '../config.js';

export default class LogsView {
  static render(model) {
    const logs = model.exitLogs || [];
    const userGate = model.currentUser?.gate || 'all';
    
    const todayStr = schoolDateKey(new Date());
    const todayLogs = logs.filter(l => l.timestamp && schoolDateKey(l.timestamp) === todayStr);
    const grantedLogs = logs.filter(l => l.result === 'granted');
    const grantRate = logs.length > 0 ? ((grantedLogs.length / logs.length) * 100).toFixed(1) + '%' : '0%';
    
    const gateCounts = {};
    logs.forEach(l => { if (l.gate) gateCounts[l.gate] = (gateCounts[l.gate] || 0) + 1; });
    const mostActiveGate = Object.keys(gateCounts).sort((a, b) => gateCounts[b] - gateCounts[a])[0] || 'None';

    return `
      <div class="kpi-strip">
        <div class="kpi-card kpi-purple">
          <div class="kpi-icon">${Icons['file-text'](20)}</div>
          <div class="kpi-info"><div class="kpi-val">${logs.length}</div><div class="kpi-lbl">Total Records</div></div>
        </div>
        <div class="kpi-card kpi-green">
          <div class="kpi-icon">${Icons['door-open'](20)}</div>
          <div class="kpi-info"><div class="kpi-val">${todayLogs.filter(l => l.result !== 'denied').length}</div><div class="kpi-lbl">Today's Exits</div></div>
        </div>
        <div class="kpi-card kpi-blue">
          <div class="kpi-icon">${Icons['check-circle'](20)}</div>
          <div class="kpi-info"><div class="kpi-val">${grantRate}</div><div class="kpi-lbl">Grant Rate</div></div>
        </div>
        <div class="kpi-card kpi-orange">
          <div class="kpi-icon">${Icons['bar-chart'](20)}</div>
          <div class="kpi-info"><div class="kpi-val">${escapeHTML(mostActiveGate)}</div><div class="kpi-lbl">Most Active Gate</div></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">Exit Logs</div>
            <div class="card-sub">Every gate pass scan, newest first</div>
          </div>
          <div class="flex gap-8 items-center">
            <button class="btn btn-ghost btn-sm" id="logs-btn-export">
              ${Icons['download'](14)} Export CSV
            </button>
            <button class="btn btn-danger btn-sm" id="logs-btn-clear">
              ${Icons['trash'](14)} Clear on This Device
            </button>
          </div>
        </div>
        
        <div class="logs-filter-bar">
          <div class="form-group logs-search-group">
            <input type="text" id="logs-search" class="form-input" aria-label="Search logs" placeholder="Search by student ID or name...">
          </div>
          <div class="form-group logs-select-group">
            <select id="logs-filter-grade" class="form-input" aria-label="Filter by grade">
              <option value="all">All Grades</option>
              <option value="Pre-school">Pre-school</option>
              <option value="Grade 1">Grade 1</option>
              <option value="Grade 2">Grade 2</option>
              <option value="Grade 3">Grade 3</option>
              <option value="Grade 4">Grade 4</option>
              <option value="Grade 5">Grade 5</option>
              <option value="Grade 6">Grade 6</option>
              <option value="Grade 7">Grade 7</option>
              <option value="Grade 8">Grade 8</option>
              <option value="Grade 9">Grade 9</option>
              <option value="Grade 10">Grade 10</option>
              <option value="Grade 11">Grade 11</option>
              <option value="Grade 12">Grade 12</option>
              <option value="IB1">IB1</option>
              <option value="IB2">IB2</option>
              <option value="College">College</option>
            </select>
          </div>
          <div class="form-group logs-select-group">
            <select id="logs-filter-gate" class="form-input" aria-label="Filter by gate">
              <option value="all">All Gates</option>
              ${(model.getActiveGates && model.getActiveGates().length > 0
                ? model.getActiveGates()
                : [{ name: 'Tropical Gate' }, { name: 'Gate 1' }, { name: 'Gate 2' }, { name: 'College Gate' }, { name: 'Monarchs Gym' }]
              ).map(g => `<option value="${escapeHTML(g.name)}" ${userGate === g.name ? 'selected' : ''}>${escapeHTML(g.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group logs-time-group">
            <span class="logs-time-label">Time:</span>
            <input type="time" id="logs-filter-time-from" aria-label="From time" class="form-input logs-time-input">
            <span class="logs-time-label">to</span>
            <input type="time" id="logs-filter-time-to" aria-label="To time" class="form-input logs-time-input">
          </div>
        </div>

        <div class="tbl-wrap">
          <table id="logs-table" class="tbl-stack">
            <thead>
              <tr>
                <th>Date & Time</th>
                <th>Student</th>
                <th>Gate</th>
                <th>Result</th>
                <th>Pass Type</th>
              </tr>
            </thead>
            <tbody>
              ${this.renderTableRows(logs, model)}
            </tbody>
          </table>
        </div>
        
        <!-- Pagination Footer -->
        <div id="logs-pagination" class="pagination-bar"></div>
      </div>
    `;
  }

  static renderTableRows(logs, model) {
    if (!logs || logs.length === 0) {
      return `<tr><td colspan="5" class="empty">
        <div class="empty-state">
          ${Icons['clock'] ? Icons['clock'](48) : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>'}
          <div class="empty-state-title">No Scan Logs</div>
          <div class="empty-state-sub">There are no exit logs recorded yet or matching your current filters.</div>
        </div>
      </td></tr>`;
    }

    return logs.map(log => {
      const student = model.getStudentByPassId(log.studentId) || model.getStudentByStudId(log.studentId);
      const sName = student ? escapeHTML(student.name) : 'Unknown';
      const sId = student ? escapeHTML(student.studid || student.id) : escapeHTML(log.studentId);
      const sGrade = student ? escapeHTML(student.grade) : '';
      
      const date = new Date(log.timestamp);
      const dateStr = date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: SCHOOL_TIME_ZONE });
      const timeStr = date.toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit', timeZone: SCHOOL_TIME_ZONE });
      const timeVal = schoolTimeKey(date);
      
      const isDenied = log.result === 'denied';
      const rowGate = escapeHTML(log.gate || 'Gate 1');

      return `
        <tr data-gate="${rowGate}" data-grade="${sGrade}" data-time="${timeVal}">
          <td>
            <div style="font-weight: 600;">${dateStr}</div>
            <div style="font-size: 11px; color: var(--text3);">${timeStr}</div>
          </td>
          <td>
            <div style="font-weight: 600;">${sName}</div>
            <div style="font-size: 11px; color: var(--text3);">${sId}</div>
          </td>
          <td data-label="Gate">${rowGate}</td>
          <td data-label="Result">
            <span class="badge ${isDenied ? 'b-denied' : 'b-active'}">${isDenied ? 'Denied' : 'Granted'}</span>
          </td>
          <td data-label="Pass type">
            <span class="badge b-info">${escapeHTML(log.passType || 'PGP')}</span>
          </td>
        </tr>
      `;
    }).join('');
  }
}
