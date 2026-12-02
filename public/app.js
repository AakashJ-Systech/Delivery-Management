const $ = (selector) => document.querySelector(selector);

const THEME_STORAGE_KEY = 'dm_compliance_theme';

const state = {
  meta: null,
  matrixRows: [],
  openIds: new Set(),
  detailCache: new Map()
};

const tipEl = $('#tip');

const KPI_ICONS = {
  projects:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-6l-2-2H5a2 2 0 0 0-2 2z"/></svg>',
  compliant:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
  overall:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>',
  alert:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>'
};

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  const toggleBtn = $('#themeToggle');
  if (toggleBtn) {
    toggleBtn.textContent = isDark ? 'Light mode' : 'Dark mode';
    toggleBtn.setAttribute('aria-pressed', String(isDark));
  }
}

function initTheme() {
  const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
  applyTheme(saved === 'dark' ? 'dark' : 'light');

  $('#themeToggle').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
    applyTheme(next);
  });
}

function bindTip(el, html) {
  el.addEventListener('mousemove', (ev) => {
    tipEl.innerHTML = html;
    tipEl.style.display = 'block';
    tipEl.style.left = `${Math.min(ev.clientX + 14, window.innerWidth - 340)}px`;
    tipEl.style.top = `${ev.clientY + 14}px`;
  });
  el.addEventListener('mouseleave', () => {
    tipEl.style.display = 'none';
  });
}

function getFilterQueryString() {
  const params = new URLSearchParams();
  const accountType = $('#fAcc').value;
  const engagementType = $('#fEng').value;
  const dm = $('#fDm').value;
  const currentStage = $('#fStage').value;

  if (accountType) params.set('accountType', accountType);
  if (engagementType) params.set('engagementType', engagementType);
  if (dm) params.set('dm', dm);
  if (currentStage) params.set('currentStage', currentStage);
  return params.toString();
}

async function fetchJson(url) {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Request failed (${res.status})`);
  }
  return data;
}

async function ensureProjectDetail(id) {
  if (state.detailCache.has(id)) {
    return state.detailCache.get(id);
  }
  const detail = await fetchJson(`/api/projects/${id}`);
  state.detailCache.set(id, detail);
  return detail;
}

function renderKpis(summary) {
  const overall = summary.overallCompliancePct === null ? '–' : summary.overallCompliancePct;
  const hot = summary.highestNonComplianceStage;
  const hotHtml = hot
    ? `S${hot.n}<small> · ${hot.pctNo}% No</small>`
    : '–';
  const hotCaption = hot ? esc(hot.name) : 'No projects in selection';

  $('#kpis').innerHTML = `
    <div class="card kpi">
      <div class="kpi-head">
        <span class="kpi-icon">${KPI_ICONS.projects}</span>
        <span class="lbl">Active projects</span>
      </div>
      <div class="val">${summary.activeProjects}</div>
      <div class="kpi-cap">Filtered portfolio scope</div>
    </div>
    <div class="card kpi">
      <div class="kpi-head">
        <span class="kpi-icon">${KPI_ICONS.compliant}</span>
        <span class="lbl">Fully compliant (100%)</span>
      </div>
      <div class="val">${summary.fullyCompliantProjects}<small> of ${summary.activeProjects}</small></div>
      <div class="kpi-cap">Zero missed steps recorded</div>
    </div>
    <div class="card kpi">
      <div class="kpi-head">
        <span class="kpi-icon">${KPI_ICONS.overall}</span>
        <span class="lbl">Overall compliance</span>
      </div>
      <div class="val">${overall}%</div>
      <div class="kpi-cap">Across all answered steps</div>
    </div>
    <div class="card kpi alert">
      <div class="kpi-head">
        <span class="kpi-icon">${KPI_ICONS.alert}</span>
        <span class="lbl">Highest non-compliance</span>
      </div>
      <div class="val">${hotHtml}</div>
      <div class="kpi-cap">${hotCaption}</div>
    </div>
  `;
}

function renderExpandPanel(detail, colCount, animateOpen = true) {
  const stageCards = detail.stages
    .map((stage) => {
      const headText = stage.skipped
        ? 'Skipped'
        : stage.answered > 0
          ? `${stage.yes}/${stage.answered} happened`
          : 'Yet to reach';
      const headColor = stage.no > 0 ? 'var(--r3)' : stage.yes > 0 ? 'var(--good)' : 'var(--ink-2)';

      const stepsHtml = stage.steps
        .map((step) => {
          const icon =
            step.answer === 'Yes'
              ? '<span class="ic y">✓</span>'
              : step.answer === 'No'
                ? '<span class="ic n">✕</span>'
                : '<span class="ic w">–</span>';
          const rowClass = step.answer === 'No' ? 'no' : step.answer === 'Yes' ? '' : 'mute';
          const gateTag = step.gate ? ` <span class="tag g">G${step.gate}</span>` : '';
          return `<div class="q ${rowClass}">${icon}<span class="qid">${esc(step.id)}</span><span>${esc(step.text)}${gateTag}</span></div>`;
        })
        .join('');

      return `<div class="sb"><h4>${esc(stage.short)} – ${esc(stage.name)}<span style="color:${headColor}">${headText}</span></h4>${stepsHtml}</div>`;
    })
    .join('');

  return `
    <tr class="exp" data-exp-id="${detail.id}">
      <td colspan="${colCount}">
        <div class="exp-anim${animateOpen ? ' is-open' : ''}">
          <div class="exp-inner">
            <div class="exp-wrap">
              <div class="exp-key">
                <span><span class="ic y" style="padding:0 5px">✓</span> Happened</span>
                <span><span class="ic n" style="padding:0 5px">✕</span> Did not happen</span>
                <span><span class="ic w" style="padding:0 5px">–</span> Yet to reach / skipped</span>
              </div>
              ${stageCards}
            </div>
          </div>
        </div>
      </td>
    </tr>
  `;
}

function gateClass(status) {
  if (status === '✕') return 'c-r3';
  if (status === '✓') return 'c-good';
  return 'c-na';
}

function renderMatrix(rows, animateTargetId = null) {
  const stages = state.meta.stages;
  const colCount = 1 + stages.length + 3 + 2;

  const phaseHeader = `
    <tr>
      <th class="sticky-col"></th>
      <th class="ph" colspan="4">Phase 1 · Lead → Contract</th>
      <th class="ph p2" colspan="3">Phase 2 · Kick-off → Validated</th>
      <th class="ph p3" colspan="2">Phase 3 · Go-live → Close</th>
      <th colspan="3">Gates</th>
      <th colspan="2"></th>
    </tr>
  `;

  const columnHeader = `
    <tr>
      <th class="sticky-col" style="text-align:left">Project</th>
      ${stages
        .map(
          (s) =>
            `<th class="stage-col" title="${esc(s.name)}">${esc(s.short)}<br><span style="font-weight:500;color:var(--ink-3);text-transform:none;letter-spacing:0">${esc(s.name.split(' ')[0])}</span></th>`
        )
        .join('')}
      <th>G1</th>
      <th>G2</th>
      <th>G3</th>
      <th>Score</th>
      <th>No</th>
    </tr>
  `;

  if (rows.length === 0) {
    $('#matrix').innerHTML = `
      <thead>${phaseHeader}${columnHeader}</thead>
      <tbody><tr><td colspan="${colCount}" class="empty-state">No projects match the selected filters.</td></tr></tbody>
    `;
    return;
  }

  const bodyRows = rows
    .map((row) => {
      const cellsHtml = row.stageCells
        .map((cell) => {
          if (cell.skipped) {
            return '<td class="cell c-skip">Skip</td>';
          }
          if (cell.answered === 0) {
            return '<td class="cell c-na">–</td>';
          }
          const missHtml =
            cell.missedSteps.length > 0
              ? '<br><br>Did not happen:<br>' +
                cell.missedSteps.map((m) => `✕ ${esc(m.id)} ${esc(m.text)}`).join('<br>')
              : '';
          const tipHtml = `<b>${esc(row.code)} · Stage ${cell.stage} – ${esc(cell.name)}</b><br>${cell.yes} of ${cell.answered} steps happened (${cell.pct}%)${missHtml}`;
          return `<td class="cell ${cell.band}" data-tip="${encodeURIComponent(tipHtml)}">${cell.yes}/${cell.answered}</td>`;
        })
        .join('');

      const gatesHtml = [row.gates.g1, row.gates.g2, row.gates.g3]
        .map((g) => `<td class="gt"><span class="gate-badge ${gateClass(g)}">${g}</span></td>`)
        .join('');

      const isOpen = state.openIds.has(row.id);
      const detail = isOpen ? state.detailCache.get(row.id) : null;
      const scoreText = row.score === null ? '–' : `${row.score}%`;
      const shouldStartClosed = animateTargetId === row.id;

      return `
        <tr class="proj-row ${isOpen ? 'open' : ''}">
          <td class="pj" data-id="${row.id}">
            <span class="chev">▸</span> ${esc(row.code)} · ${esc(row.client)}
            <small style="padding-left:18px">${esc(row.accountType)} account</small>
          </td>
          ${cellsHtml}
          ${gatesHtml}
          <td class="tot ${row.scoreBand}">${scoreText}</td>
          <td class="tot" style="color:${row.noCount ? 'var(--r3)' : 'var(--good)'}">${row.noCount}</td>
        </tr>
        ${isOpen && detail ? renderExpandPanel(detail, colCount, !shouldStartClosed) : ''}
      `;
    })
    .join('');

  $('#matrix').innerHTML = `<thead>${phaseHeader}${columnHeader}</thead><tbody>${bodyRows}</tbody>`;

  if (animateTargetId !== null) {
    const animEl = document.querySelector(`tr.exp[data-exp-id="${animateTargetId}"] .exp-anim`);
    if (animEl) {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          animEl.classList.add('is-open');
        });
      });
    }
  }

  document.querySelectorAll('#matrix td[data-tip]').forEach((td) => {
    bindTip(td, decodeURIComponent(td.dataset.tip));
  });

  document.querySelectorAll('#matrix td.pj').forEach((td) => {
    td.addEventListener('click', async () => {
      const id = Number(td.dataset.id);
      if (state.openIds.has(id)) {
        const expRow = document.querySelector(`tr.exp[data-exp-id="${id}"]`);
        const animEl = expRow?.querySelector('.exp-anim');
        state.openIds.delete(id);
        if (animEl) {
          animEl.classList.remove('is-open');
          window.setTimeout(() => renderMatrix(state.matrixRows), 230);
          return;
        }
        renderMatrix(state.matrixRows);
      } else {
        state.openIds.add(id);
        await ensureProjectDetail(id);
        renderMatrix(state.matrixRows, id);
      }
    });
  });
}

function renderStageBars(data) {
  const scaleMax = Math.max(40, data.maxPctNo || 0);
  $('#stageBars').innerHTML = data.stages
    .map((stage) => {
      const hl = stage.n === data.highestStageN;
      const widthPct = (stage.pctNo / scaleMax) * 100;
      const label = `${stage.short} ${stage.name}`;
      return `
        <div class="bar${hl ? ' hl' : ''}">
          <div class="nm" title="${esc(label)}">${esc(label)}</div>
          <div class="tr"><div class="fl" style="width:${widthPct}%"></div></div>
          <div class="v">${stage.pctNo}%</div>
        </div>
      `;
    })
    .join('');
}

function renderTopMissed(steps) {
  $('#topQ').innerHTML = steps
    .map(
      (step, index) => `
      <li>
        <span class="rank-chip">${index + 1}</span>
        <span class="qid">${esc(step.id)}</span>
        <span class="step-desc"><span class="step-txt" title="${esc(step.text)}">${esc(step.text)}</span><span class="tag">${esc(step.role)}</span>${step.gate ? `<span class="tag g">Gate ${step.gate}</span>` : ''}</span>
        <span class="qn">${step.noCount}</span>
      </li>
    `
    )
    .join('');
}

async function refreshDashboard() {
  const qs = getFilterQueryString();
  const suffix = qs ? `?${qs}` : '';
  const topSuffix = qs ? `?limit=5&${qs}` : '?limit=5';

  const [summary, matrixData, stageNonCompliance, topMissed] = await Promise.all([
    fetchJson(`/api/summary${suffix}`),
    fetchJson(`/api/matrix${suffix}`),
    fetchJson(`/api/stages/non-compliance${suffix}`),
    fetchJson(`/api/steps/top-missed${topSuffix}`)
  ]);

  state.matrixRows = matrixData.rows;

  const openVisibleIds = state.matrixRows
    .map((r) => r.id)
    .filter((id) => state.openIds.has(id));
  if (openVisibleIds.length > 0) {
    await Promise.all(openVisibleIds.map((id) => ensureProjectDetail(id)));
  }

  renderKpis(summary);
  renderMatrix(state.matrixRows);
  renderStageBars(stageNonCompliance);
  renderTopMissed(topMissed.steps);
}

async function init() {
  initTheme();

  const meta = await fetchJson('/api/meta');
  state.meta = meta;

  if (meta.brandName) {
    $('#appBrand').textContent = meta.brandName;
  }
  $('#snapshotDate').textContent = meta.snapshotDate;

  meta.filterOptions.deliveryManagers.forEach((dm) => {
    const opt = document.createElement('option');
    opt.value = dm;
    opt.textContent = dm;
    $('#fDm').appendChild(opt);
  });

  meta.filterOptions.stages.forEach((stage) => {
    const opt = document.createElement('option');
    opt.value = String(stage.value);
    opt.textContent = stage.label;
    $('#fStage').appendChild(opt);
  });

  ['#fAcc', '#fEng', '#fDm', '#fStage'].forEach((id) => {
    $(id).addEventListener('change', () => {
      refreshDashboard().catch(console.error);
    });
  });

  $('#reset').addEventListener('click', () => {
    ['#fAcc', '#fEng', '#fDm', '#fStage'].forEach((id) => {
      $(id).value = '';
    });
    refreshDashboard().catch(console.error);
  });

  $('#expAll').addEventListener('click', async () => {
    const ids = state.matrixRows.map((r) => r.id);
    ids.forEach((id) => state.openIds.add(id));
    await Promise.all(ids.map((id) => ensureProjectDetail(id)));
    renderMatrix(state.matrixRows);
  });

  $('#colAll').addEventListener('click', () => {
    state.openIds.clear();
    renderMatrix(state.matrixRows);
  });

  if (window.location.search.includes('demo')) {
    state.openIds.add(2);
  }

  await refreshDashboard();
}

init().catch((err) => {
  console.error('Failed to initialize dashboard:', err);
});
