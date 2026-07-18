const $ = (id) => document.getElementById(id);

let tableMeta = [];
let queryDefs = [];
let appState = {
  session: null,
  queries: [],
  activeTabId: 'home',
  openTabs: [{ id: 'home', type: 'home', title: '系统首页' }],
  formValues: {},
  results: {}
};

function setMessage(text, ok = false) {
  const el = $('message');
  if (!el) return;
  el.textContent = text || '';
  el.style.color = ok ? '#0f8a5f' : '#d92d20';
}

function getVisibleQueries() {
  return queryDefs.filter((query) => {
    if (!query.permissions?.length) return true;
    const role = appState.session?.role;
    const perms = appState.session?.permissions || [];
    return query.permissions.includes(role) || query.permissions.some((perm) => perms.includes(perm));
  });
}

function findQuery(id) {
  return queryDefs.find((item) => item.id === id);
}

function getActiveTab() {
  return appState.openTabs.find((tab) => tab.id === appState.activeTabId) || appState.openTabs[0];
}

function persistFormValue(queryId, field, value) {
  appState.formValues[queryId] = appState.formValues[queryId] || {};
  appState.formValues[queryId][field] = value;
}

function getFormValue(queryId, field) {
  return appState.formValues[queryId]?.[field] || '';
}

function renderSideMenu() {
  const menu = $('sideMenu');
  const queries = getVisibleQueries();

  menu.innerHTML = queries.map((query) => {
    const active = appState.openTabs.some((tab) => tab.type === 'query' && tab.queryId === query.id);
    return `
      <button class="menuItem ${active ? 'active' : ''}" data-menu-query="${query.id}">
        <span class="menuIcon">⌕</span>
        <span class="menuText">${query.label}</span>
      </button>
    `;
  }).join('') || '<div class="emptySide">暂无可用菜单</div>';
}

function renderPermissionText() {
  const perms = appState.session?.permissions || [];
  const role = appState.session?.role || '未登录';
  $('permissionText').textContent = appState.session
    ? `${role} · ${perms.length} 项权限`
    : '请先登录';
  $('statusText').textContent = appState.session ? `${appState.session.displayName}` : '未登录';
  $('loginState').textContent = appState.session ? '已登录' : '未登录';
}

function renderTabs() {
  const tabList = $('tabList');
  tabList.innerHTML = appState.openTabs.map((tab) => {
    const active = tab.id === appState.activeTabId;
    return `
      <div class="tab ${active ? 'active' : ''}" data-tab-id="${tab.id}">
        <span>${tab.title}</span>
        ${tab.closable ? `<button class="tabClose" data-close-tab="${tab.id}">×</button>` : ''}
      </div>
    `;
  }).join('');
}

function renderHome() {
  $('homeView').classList.remove('hidden');
  $('queryView').classList.add('hidden');
  $('queryCount').textContent = String(getVisibleQueries().length);
  $('pageSubtitle').textContent = '系统首页';
}

function renderQueryPage(queryId) {
  const query = findQuery(queryId);
  if (!query) return;

  $('homeView').classList.add('hidden');
  $('queryView').classList.remove('hidden');
  $('queryLabel').textContent = query.label;
  $('queryHint').textContent = `表：${query.schema || 'dbo'}.${query.tableName}`;
  $('pageSubtitle').textContent = query.label;

  const container = $('dynamicForm');
  container.innerHTML = query.conditions.map((field) => {
    const currentValue = getFormValue(query.id, field.name);
    if (field.type === 'select') {
      return `
        <label>
          ${field.label}${field.required ? '<span class="required">*</span>' : ''}
          <select data-query="${query.id}" data-field="${field.name}">
            <option value="">请选择</option>
            ${(field.options || []).map((opt) => `<option value="${opt.value}" ${String(opt.value) === String(currentValue) ? 'selected' : ''}>${opt.label}</option>`).join('')}
          </select>
        </label>
      `;
    }

    if (field.type === 'datetime') {
      return `
        <label>
          ${field.label}
          <input data-query="${query.id}" data-field="${field.name}" type="datetime-local" value="${currentValue}" />
        </label>
      `;
    }

    return `
      <label class="${field.fullWidth ? 'span2' : ''}">
        ${field.label}
        <input data-query="${query.id}" data-field="${field.name}" value="${currentValue}" placeholder="${field.placeholder || ''}" />
      </label>
    `;
  }).join('');

  const result = appState.results[query.id] || { rows: [] };
  renderResult(query, result.rows || []);
}

function renderResult(query, rows = []) {
  const head = $('resultHead');
  const body = $('resultBody');
  head.innerHTML = '';
  body.innerHTML = '';

  if (!rows.length) {
    body.innerHTML = '<tr><td class="noData">暂无数据</td></tr>';
    return;
  }

  const columns = query?.resultColumns?.length
    ? query.resultColumns.map((item) => item.key)
    : Object.keys(rows[0]);
  const labels = query?.resultColumns?.length
    ? query.resultColumns
    : columns.map((key) => ({ key, label: key }));

  head.innerHTML = `<tr>${labels.map((item) => `<th>${item.label}</th>`).join('')}</tr>`;
  body.innerHTML = rows.map((row, index) => {
    const displayRow = query?.resultColumns?.length ? { Seq: index + 1, ...row } : row;
    return `<tr>${columns.map((key) => `<td>${displayRow[key] ?? ''}</td>`).join('')}</tr>`;
  }).join('');
}

function openQueryTab(queryId) {
  const query = findQuery(queryId);
  if (!query) return;

  const existing = appState.openTabs.find((tab) => tab.type === 'query' && tab.queryId === queryId);
  if (!existing) {
    appState.openTabs.push({ id: `q_${queryId}`, type: 'query', queryId, title: query.label, closable: true });
  }
  appState.activeTabId = existing ? existing.id : `q_${queryId}`;
  syncUi();
}

function closeTab(tabId) {
  const tab = appState.openTabs.find((item) => item.id === tabId);
  if (!tab || !tab.closable) return;
  appState.openTabs = appState.openTabs.filter((item) => item.id !== tabId);
  if (appState.activeTabId === tabId) {
    appState.activeTabId = 'home';
  }
  syncUi();
}

function syncUi() {
  renderPermissionText();
  renderSideMenu();
  renderTabs();
  const tab = getActiveTab();
  if (!tab || tab.type === 'home') {
    renderHome();
  } else {
    renderQueryPage(tab.queryId);
  }
}

function collectFilters(query) {
  const values = {};
  for (const field of query.conditions || []) {
    const input = document.querySelector(`[data-query="${query.id}"][data-field="${field.name}"]`);
    if (input) {
      values[field.name] = input.value;
      persistFormValue(query.id, field.name, input.value);
    }
  }
  return values;
}

async function loadMetadata() {
  const meta = await window.api.getMetadata();
  tableMeta = meta.queryTables || [];
  queryDefs = meta.queries || [];
  $('sourceText').textContent = meta.authMode === 'sqlserver' ? '后台配置驱动' : '演示模式';
}

async function refreshSession() {
  const { session } = await window.api.getSession();
  appState.session = session || null;

  if (!session) {
    appState.openTabs = [{ id: 'home', type: 'home', title: '系统首页' }];
    appState.activeTabId = 'home';
  }

  syncUi();
}

$('sideMenu').addEventListener('click', (event) => {
  const button = event.target.closest('[data-menu-query]');
  if (!button) return;
  openQueryTab(button.dataset.menuQuery);
});

$('tabList').addEventListener('click', (event) => {
  const closeButton = event.target.closest('[data-close-tab]');
  if (closeButton) {
    closeTab(closeButton.dataset.closeTab);
    return;
  }

  const tab = event.target.closest('[data-tab-id]');
  if (!tab) return;
  appState.activeTabId = tab.dataset.tabId;
  syncUi();
});

$('dynamicForm').addEventListener('input', (event) => {
  const target = event.target;
  const queryId = target.dataset.query;
  const fieldName = target.dataset.field;
  if (!queryId || !fieldName) return;
  persistFormValue(queryId, fieldName, target.value);
});

$('queryBtn').addEventListener('click', async () => {
  const tab = getActiveTab();
  if (!tab || tab.type !== 'query') {
    setMessage('请先打开一个查询页');
    return;
  }

  const query = findQuery(tab.queryId);
  if (!query) {
    setMessage('查询定义不存在');
    return;
  }

  const filters = collectFilters(query);
  for (const field of query.conditions || []) {
    if (field.required && !filters[field.name]) {
      setMessage(`请先填写必填项：${field.label}`);
      return;
    }
  }

  setMessage('');
  const result = await window.api.query({
    queryId: query.id,
    tableName: query.tableName,
    filters
  });

  if (!result.ok) {
    setMessage(result.message || '查询失败');
    return;
  }

  appState.results[query.id] = { rows: result.rows };
  $('sourceText').textContent = result.source === 'sqlserver' ? '数据源：SQL Server' : '数据源：演示数据';
  renderResult(query, result.rows);
  setMessage(`查询成功，共 ${result.rows.length} 条`, true);
});

$('loginBtn').addEventListener('click', async () => {
  const username = $('username').value.trim();
  const password = $('password').value;
  const result = await window.api.login({ username, password });
  if (!result.ok) {
    setMessage(result.message || '登录失败');
    return;
  }

  appState.session = result.session;
  $('loginModal').classList.add('hidden');
  await loadMetadata();
  await refreshSession();
  setMessage('登录成功', true);
});

$('logoutBtn').addEventListener('click', async () => {
  await window.api.logout();
  appState.session = null;
  $('loginModal').classList.remove('hidden');
  setMessage('已退出登录', true);
  await refreshSession();
});

$('refreshBtn').addEventListener('click', async () => {
  queryDefs = [];
  tableMeta = [];
  await loadMetadata();
  await refreshSession();
  setMessage('已刷新', true);
});

$('toggleSidebar').addEventListener('click', () => {
  document.body.classList.toggle('sidebarCollapsed');
});

async function bootstrap() {
  await loadMetadata();
  await refreshSession();
  if (!appState.session) {
    $('loginModal').classList.remove('hidden');
  }
}

bootstrap();
