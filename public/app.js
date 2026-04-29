const state = {
  activeCalls: [],
  recentCalls: [],
  stats: {
    totalCalls: 0,
    avgDuration: 0,
    intelCount: 0
  },
  uptime: 0,
  activeSignature: '',
  recentSignature: '',
  personas: [],
  voices: [],
  csrfToken: null,
  selectedCallId: null,
  activeTab: localStorage.getItem('spamabyss-tab') || 'calls'
};

let eventsConnection = null;
let pollIntervalId = null;

function redactPhone(number) {
  const value = String(number || 'desconocido');
  const digits = value.replace(/\D/g, '');
  if (digits.length < 4) return 'desconocido';
  return `+${digits[0] || '1'} (XXX) XXX-**${digits.slice(-2)}`;
}

function translateScamType(type) {
  const labels = {
    tech_support: 'Soporte tecnico',
    crypto_exchange: 'Cripto / exchange',
    bank_fraud: 'Fraude bancario',
    unknown: 'Desconocido'
  };
  return labels[type] || labels.unknown;
}

function formatDuration(seconds) {
  const total = Math.max(0, Number(seconds || 0));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return minutes ? `${minutes}m ${rest}s` : `${rest}s`;
}

function callSignature(calls) {
  return calls.map((call) => [
    call.callId, call.caller, call.scamType, call.confidence, call.status, call.turns
  ].join(':')).join('|');
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
  }[char]));
}

function speakText(text) {
  const synth = window.speechSynthesis;
  if (!synth || !text) return;
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'es-ES';
  synth.speak(utterance);
}

async function apiFetch(url, options = {}) {
  if (state.csrfToken && options.method && options.method !== 'GET') {
    if (!options.headers) options.headers = {};
    options.headers['X-CSRF-Token'] = state.csrfToken;
  }
  let res = await fetch(url, options);
  if (res.status === 403 && options.method && options.method !== 'GET') {
    await loadCsrfToken();
    if (!options.headers) options.headers = {};
    if (state.csrfToken) options.headers['X-CSRF-Token'] = state.csrfToken;
    res = await fetch(url, options);
  }
  if (res.status === 401) { window.location.href = '/login'; return null; }
  return res;
}

function renderCounters() {
  document.getElementById('active-count').textContent = state.activeCalls.length;
  document.getElementById('active-label').textContent = state.activeCalls.length
    ? `${state.activeCalls.length} en curso`
    : 'Sin llamadas';
  document.getElementById('uptime').textContent = formatDuration(state.uptime);
  document.getElementById('total-calls').textContent = state.stats.totalCalls || 0;
  document.getElementById('avg-duration').textContent = formatDuration(state.stats.avgDuration || 0);
  document.getElementById('intel-count').textContent = state.stats.intelCount || 0;
  document.getElementById('success-rate').textContent = state.stats.totalCalls ? '100%' : '0%';
}

function renderActiveCalls(force = false) {
  const signature = callSignature(state.activeCalls);
  if (!force && signature === state.activeSignature) {
    updateActiveDurations();
    return;
  }

  state.activeSignature = signature;
  const container = document.getElementById('active-calls');
  if (!state.activeCalls.length) {
    state.selectedCallId = null;
    container.className = 'call-grid empty-state';
    container.innerHTML = '<p>No hay llamadas activas. Crea una demo o espera una llamada.</p>';
    loadTranscript(null);
    return;
  }

  container.className = 'call-grid';
  container.innerHTML = state.activeCalls.map((call) => {
    const startedAt = Number(call.startedAt || Date.now());
    return `
    <article class="call-card ${state.selectedCallId === call.callId ? 'selected' : ''}" data-call-id="${escapeHtml(call.callId)}" data-started-at="${startedAt}">
      <div class="call-card-head">
        <h3>${redactPhone(call.caller)}</h3>
        <span>${escapeHtml(translateScamType(call.scamType))}</span>
      </div>
      <div class="waveform" aria-hidden="true">
        ${renderSpectrum(call)}
      </div>
      <div class="call-meta">
        <span>Confianza<strong>${Math.round(Number(call.confidence || 0) * 100)}%</strong></span>
        <span>Duracion<strong class="live-duration">${formatDuration(elapsedSeconds(startedAt))}</strong></span>
        <span>Turnos<strong>${Number(call.turns || 0)}</strong></span>
        <span>Estado<strong>${escapeHtml(call.status || 'activa')}</strong></span>
      </div>
      ${call.isDemo ? `<button type="button" class="action-button end-demo-btn" data-call-id="${escapeHtml(call.callId)}">Finalizar demo</button>` : ''}
    </article>`;
  }).join('');

  container.querySelectorAll('.call-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.selectedCallId = card.dataset.callId;
      renderActiveCalls(true);
      loadTranscript(card.dataset.callId);
    });
  });
  container.querySelectorAll('.end-demo-btn').forEach((btn) => {
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      endDemoCall(btn.dataset.callId);
    });
  });

  if (!state.selectedCallId || !state.activeCalls.some((call) => call.callId === state.selectedCallId)) {
    state.selectedCallId = state.activeCalls[0]?.callId || null;
  }
  if (state.selectedCallId) {
    loadTranscript(state.selectedCallId);
  } else {
    loadTranscript(null);
  }
}

function renderSpectrum(call) {
  const label = `Incoming call from ${redactPhone(call.caller)}`;
  return `
    <div class="waveform-grid"></div>
    <svg class="waveform-svg" viewBox="0 0 900 180" preserveAspectRatio="none" aria-hidden="true">
      <path class="wave-path wave-path-a" d="M0 90 C 40 25, 80 25, 120 90 S 200 155, 240 90 S 320 25, 360 90 S 440 155, 480 90 S 560 25, 600 90 S 680 155, 720 90 S 800 25, 840 90 S 920 155, 960 90"></path>
      <path class="wave-path wave-path-b" d="M0 90 C 40 150, 80 150, 120 90 S 200 30, 240 90 S 320 150, 360 90 S 440 30, 480 90 S 560 150, 600 90 S 680 30, 720 90 S 800 150, 840 90 S 920 30, 960 90"></path>
      <path class="wave-path wave-path-c" d="M0 90 C 55 60, 95 135, 150 90 S 245 45, 300 90 S 395 135, 450 90 S 545 45, 600 90 S 695 135, 750 90 S 845 45, 900 90"></path>
    </svg>
    <div class="waveform-pill">${escapeHtml(label)}</div>
  `;
}

function updateActiveDurations() {
  document.querySelectorAll('.call-card[data-started-at]').forEach((card) => {
    const duration = card.querySelector('.live-duration');
    if (!duration) return;
    duration.textContent = formatDuration(elapsedSeconds(Number(card.dataset.startedAt)));
  });
}

function elapsedSeconds(startedAt) {
  return Math.floor((Date.now() - Number(startedAt || Date.now())) / 1000);
}

function renderRecentCalls(force = false) {
  const signature = callSignature(state.recentCalls);
  if (!force && signature === state.recentSignature) return;
  state.recentSignature = signature;

  const tbody = document.getElementById('recent-calls');
  document.getElementById('recent-count').textContent = `${state.recentCalls.length} registradas`;

  if (!state.recentCalls.length) {
    tbody.innerHTML = '<tr><td colspan="5">No hay llamadas recientes.</td></tr>';
    return;
  }

  tbody.innerHTML = state.recentCalls.map((call) => `
    <tr>
      <td>${redactPhone(call.caller)}</td>
      <td>${escapeHtml(translateScamType(call.scamType))}</td>
      <td>${formatDuration(call.duration || 0)}</td>
      <td>${Number(call.turns || 0)}</td>
      <td>${call.endedAt ? new Date(call.endedAt).toLocaleTimeString('es-ES') : '-'}</td>
    </tr>
  `).join('');
}

function render(force = false) {
  renderCounters();
  renderActiveCalls(force);
  renderRecentCalls(force);
}

function applySnapshot(data) {
  state.activeCalls = data.activeCalls || [];
  state.recentCalls = data.recentCalls || [];
  state.stats = data.stats || state.stats;
  state.uptime = data.uptime || state.uptime;
  render();
}

async function pollStats() {
  const response = await fetch('/api/stats');
  if (response.status === 401) { window.location.href = '/login'; return; }
  if (!response.ok) return;
  applySnapshot(await response.json());
  if (state.selectedCallId) loadTranscript(state.selectedCallId);
}

function connectEvents() {
  if (!window.EventSource) {
    if (!pollIntervalId) pollIntervalId = setInterval(pollStats, 5000);
    return;
  }

  if (eventsConnection) return;

  eventsConnection = new EventSource('/events');
  eventsConnection.onmessage = (message) => {
    const event = JSON.parse(message.data);
    if (event.type === 'snapshot') { applySnapshot(event.data); return; }
    pollStats();
  };
  eventsConnection.onerror = () => {
    if (eventsConnection) {
      eventsConnection.close();
      eventsConnection = null;
    }
    if (!pollIntervalId) pollIntervalId = setInterval(pollStats, 5000);
  };
}

function closeEventsConnection() {
  if (eventsConnection) {
    eventsConnection.close();
    eventsConnection = null;
  }
}

function setupTheme() {
  const stored = localStorage.getItem('spamabyss-theme') || 'dark';
  setTheme(stored);
  document.querySelectorAll('[data-theme-option]').forEach((button) => {
    button.addEventListener('click', () => setTheme(button.dataset.themeOption));
  });
}

function setTheme(theme) {
  const selected = theme === 'original' ? 'original' : 'dark';
  document.body.dataset.theme = selected;
  localStorage.setItem('spamabyss-theme', selected);
  document.querySelectorAll('[data-theme-option]').forEach((button) => {
    button.classList.toggle('active', button.dataset.themeOption === selected);
  });
}

function setupTabs() {
  const tabs = document.querySelectorAll('.tab');
  const contents = document.querySelectorAll('.tab-content');

  function activateTab(tabId) {
    tabs.forEach((t) => t.classList.toggle('active', t.dataset.tab === tabId));
    contents.forEach((c) => c.classList.toggle('active', c.id === `tab-${tabId}`));
    state.activeTab = tabId;
    localStorage.setItem('spamabyss-tab', tabId);

    if (tabId === 'personas') loadPersonas();
    if (tabId === 'prompts') loadPrompts();
    if (tabId === 'voices') loadVoices();
    if (tabId === 'settings') loadSettings();
  }

  tabs.forEach((tab) => tab.addEventListener('click', () => activateTab(tab.dataset.tab)));
  activateTab(state.activeTab);
}

async function loadCsrfToken() {
  try {
    const res = await fetch('/api/csrf-token');
    if (res.ok) {
      const data = await res.json();
      state.csrfToken = data.csrfToken;
    }
  } catch (_) {}
}

async function createDemoCall() {
  const res = await apiFetch('/api/demo-call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
  if (!res) return;
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    const reason = data.error || `HTTP ${res.status}`;
    alert(`No se pudo crear la demo: ${reason}`);
    return;
  }
  pollStats();
}

async function endDemoCall(callId) {
  const res = await apiFetch(`/api/calls/${callId}/end`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  if (!res) return;
  pollStats();
}

async function loadTranscript(callId) {
  const container = document.getElementById('transcript-view');
  const label = document.getElementById('transcript-label');
  if (!callId) {
    label.textContent = 'Sin llamada seleccionada';
    container.className = 'transcript-view empty-state';
    container.innerHTML = '<p>Selecciona una llamada activa para ver la transcripcion y reproducir las respuestas.</p>';
    return;
  }

  label.textContent = callId;
  try {
    const res = await fetch(`/api/calls/${callId}/transcript`);
    if (!res.ok) {
      container.className = 'transcript-view empty-state';
      container.innerHTML = '<p>No se pudo cargar la transcripcion.</p>';
      return;
    }

    const data = await res.json();
    const items = data.items || [];
    if (!items.length) {
      container.className = 'transcript-view empty-state';
      container.innerHTML = '<p>Esperando primeros turnos de la conversacion...</p>';
      return;
    }

    container.className = 'transcript-view';
    container.innerHTML = items.map((item) => `
      <div class="transcript-item ${item.role === 'assistant' ? 'assistant' : 'user'}">
        <div class="transcript-item-head">
          <strong>${item.role === 'assistant' ? 'Bot' : 'Llamante'}</strong>
          ${item.role === 'assistant' ? `<button type="button" class="action-button small play-audio-btn" data-call-id="${escapeHtml(callId)}" data-audio-index="${item.audioIndex ?? ''}" data-text="${escapeHtml(item.text || '')}">${item.audioIndex !== null ? 'Escuchar clip' : 'Preescucha local'}</button>` : ''}
        </div>
        <p>${escapeHtml(item.text || '')}</p>
      </div>
    `).join('');

    container.querySelectorAll('.play-audio-btn').forEach((button) => {
      button.addEventListener('click', async () => {
        if (button.dataset.audioIndex !== '') {
          const audio = new Audio(`/api/calls/${button.dataset.callId}/audio/${button.dataset.audioIndex}`);
          await audio.play().catch(() => speakText(button.dataset.text || ''));
          return;
        }
        speakText(button.dataset.text || '');
      });
    });
  } catch (_) {
    container.className = 'transcript-view empty-state';
    container.innerHTML = '<p>No se pudo cargar la transcripcion.</p>';
  }
}

function setupDemoButtons() {
  document.getElementById('btn-create-demo').addEventListener('click', createDemoCall);
}

async function loadPersonas() {
  try {
    const res = await fetch('/api/personas');
    if (!res.ok) return;
    state.personas = await res.json();
    renderPersonas();
  } catch (_) {}
}

function renderPersonas() {
  const container = document.getElementById('personas-list');
  if (!state.personas.length) {
    container.innerHTML = '<p class="empty-msg">No hay personajes. Crea uno nuevo.</p>';
    return;
  }

  container.innerHTML = state.personas.map((p) => `
    <div class="item-card ${p.isDefault ? 'default' : ''}">
      <div class="item-header">
        <h3>${escapeHtml(p.name)}</h3>
        ${p.isDefault ? '<span class="badge small accent">Por defecto</span>' : ''}
        ${!p.enabled ? '<span class="badge small muted">Deshabilitado</span>' : ''}
      </div>
      <div class="item-meta">
        <span>${p.age} anos</span>
        <span>${p.language}</span>
        <span>${escapeHtml(translateScamType(p.scamType))}</span>
        <span>${escapeHtml(p.voice || '')}</span>
      </div>
      <p class="item-goal">${escapeHtml(p.goal || '')}</p>
      <div class="item-actions">
        <button type="button" class="action-button small" data-edit-persona="${escapeHtml(p.id)}">Editar</button>
        <button type="button" class="action-button small" data-dup-persona="${escapeHtml(p.id)}">Duplicar</button>
        ${!p.isDefault ? `<button type="button" class="action-button small" data-default-persona="${escapeHtml(p.id)}">Por defecto</button>` : ''}
        ${!p.isDefault ? `<button type="button" class="action-button small danger" data-del-persona="${escapeHtml(p.id)}">Eliminar</button>` : ''}
      </div>
    </div>
  `).join('');

  container.querySelectorAll('[data-edit-persona]').forEach((btn) => {
    btn.addEventListener('click', () => editPersona(btn.dataset.editPersona));
  });
  container.querySelectorAll('[data-dup-persona]').forEach((btn) => {
    btn.addEventListener('click', () => duplicatePersona(btn.dataset.dupPersona));
  });
  container.querySelectorAll('[data-default-persona]').forEach((btn) => {
    btn.addEventListener('click', () => setDefaultPersona(btn.dataset.defaultPersona));
  });
  container.querySelectorAll('[data-del-persona]').forEach((btn) => {
    btn.addEventListener('click', () => deletePersona(btn.dataset.delPersona));
  });
}

function setupPersonaForm() {
  document.getElementById('btn-new-persona').addEventListener('click', () => openPersonaForm());
  document.getElementById('btn-close-persona').addEventListener('click', () => closePersonaForm());
  document.getElementById('btn-cancel-persona').addEventListener('click', () => closePersonaForm());

  document.getElementById('persona-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('persona-id').value;
    const data = {
      name: document.getElementById('persona-name').value,
      age: document.getElementById('persona-age').value,
      language: document.getElementById('persona-language').value,
      scamType: document.getElementById('persona-scamType').value,
      tone: document.getElementById('persona-tone').value,
      goal: document.getElementById('persona-goal').value,
      basePrompt: document.getElementById('persona-basePrompt').value,
      voice: document.getElementById('persona-voice').value,
      enabled: document.getElementById('persona-enabled').checked
    };

    if (id) {
      await apiFetch(`/api/personas/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    } else {
      await apiFetch('/api/personas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    }
    closePersonaForm();
    loadPersonas();
  });
}

function openPersonaForm(persona = null) {
  document.getElementById('persona-form-title').textContent = persona ? 'Editar personaje' : 'Nuevo personaje';
  document.getElementById('persona-id').value = persona ? persona.id : '';
  document.getElementById('persona-name').value = persona ? persona.name : '';
  document.getElementById('persona-age').value = persona ? persona.age : 60;
  document.getElementById('persona-language').value = persona ? persona.language : 'es';
  document.getElementById('persona-scamType').value = persona ? persona.scamType : 'unknown';
  document.getElementById('persona-tone').value = persona ? persona.tone : 'confused_cooperative';
  document.getElementById('persona-goal').value = persona ? persona.goal : '';
  document.getElementById('persona-basePrompt').value = persona ? persona.basePrompt : '';
  document.getElementById('persona-enabled').checked = persona ? persona.enabled : true;

  populateVoiceSelect('persona-voice', persona ? persona.voice : 'es-ES-AlvaroNeural');
  document.getElementById('persona-form-modal').classList.remove('hidden');
}

function closePersonaForm() {
  document.getElementById('persona-form-modal').classList.add('hidden');
}

function editPersona(id) {
  const persona = state.personas.find((p) => p.id === id);
  if (persona) openPersonaForm(persona);
}

async function duplicatePersona(id) {
  await apiFetch(`/api/personas/${id}/duplicate`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  loadPersonas();
}

async function setDefaultPersona(id) {
  await apiFetch(`/api/personas/${id}/default`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  loadPersonas();
}

async function deletePersona(id) {
  if (!confirm('Eliminar este personaje?')) return;
  await apiFetch(`/api/personas/${id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } });
  loadPersonas();
}

async function loadPrompts() {
  await loadPersonas();
  const select = document.getElementById('prompt-persona-select');
  select.innerHTML = state.personas.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');

  const defaultPersona = state.personas.find((p) => p.isDefault) || state.personas[0];
  if (defaultPersona) {
    select.value = defaultPersona.id;
    document.getElementById('prompt-editor').value = defaultPersona.basePrompt || '';
    loadPromptVersions(defaultPersona.id);
  }
}

function setupPrompts() {
  document.getElementById('prompt-persona-select').addEventListener('change', (e) => {
    const persona = state.personas.find((p) => p.id === e.target.value);
    if (persona) {
      document.getElementById('prompt-editor').value = persona.basePrompt || '';
      loadPromptVersions(persona.id);
    }
  });

  document.getElementById('btn-preview-prompt').addEventListener('click', previewPrompt);
  document.getElementById('btn-test-prompt').addEventListener('click', testPromptResponse);
}

async function loadPromptVersions(personaId) {
  try {
    const res = await fetch(`/api/personas/${personaId}/prompt-versions`);
    if (!res.ok) return;
    const versions = await res.json();
    const container = document.getElementById('prompt-versions-list');
    if (!versions.length) {
      container.innerHTML = '<p class="empty-msg">No hay versiones anteriores.</p>';
      return;
    }
    container.innerHTML = versions.map((v, i) => `
      <div class="version-item">
        <span>${new Date(v.savedAt).toLocaleString('es-ES')}</span>
        <button type="button" class="action-button small" data-restore-version="${i}">Restaurar</button>
      </div>
    `).join('');

    container.querySelectorAll('[data-restore-version]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const personaId = document.getElementById('prompt-persona-select').value;
        await apiFetch(`/api/personas/${personaId}/restore-prompt-version`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ versionIndex: Number(btn.dataset.restoreVersion) })
        });
        loadPrompts();
      });
    });
  } catch (_) {}
}

async function previewPrompt() {
  const personaId = document.getElementById('prompt-persona-select').value;
  const variables = getPromptVariables();
  const res = await apiFetch('/api/prompts/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ personaId, variables })
  });
  if (!res) return;
  const data = await res.json();
  document.getElementById('prompt-preview').textContent = data.prompt || '';
}

async function testPromptResponse() {
  const personaId = document.getElementById('prompt-persona-select').value;
  const variables = getPromptVariables();
  const userMessage = 'Hola, le llamo del soporte tecnico de su ordenador.';
  document.getElementById('prompt-response').textContent = 'Generando respuesta...';

  const res = await apiFetch('/api/prompts/test-response', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ personaId, userMessage, variables })
  });
  if (!res) return;
  const data = await res.json();
  document.getElementById('prompt-response').textContent = data.response || '';
}

function getPromptVariables() {
  return {
    email: document.getElementById('var-email').value,
    password: document.getElementById('var-password').value,
    otp: document.getElementById('var-otp').value,
    turn_count: document.getElementById('var-turn_count').value,
    scam_type: document.getElementById('var-scam_type').value,
    persona_name: document.getElementById('var-persona_name').value
  };
}

async function loadVoices() {
  try {
    const res = await fetch('/api/voices');
    if (!res.ok) return;
    state.voices = await res.json();
    renderVoices();
    populateVoiceSelect('voice-test-select', state.voices.length ? state.voices[0].id : '');
  } catch (_) {}
}

function renderVoices() {
  const container = document.getElementById('voices-list');
  container.innerHTML = state.voices.map((v) => `
    <div class="item-card">
      <div class="item-header">
        <h3>${escapeHtml(v.name)}</h3>
        <span class="badge small">${escapeHtml(v.lang)}</span>
      </div>
      <div class="item-meta">
        <span>${escapeHtml(v.gender)}</span>
        <span class="mono">${escapeHtml(v.id)}</span>
      </div>
    </div>
  `).join('');
}

function setupVoiceTest() {
  document.getElementById('btn-test-voice').addEventListener('click', async () => {
    const voiceId = document.getElementById('voice-test-select').value;
    const text = document.getElementById('voice-test-text').value;
    document.getElementById('voice-test-result').classList.remove('hidden');
    document.getElementById('voice-test-output').textContent = 'Sintetizando...';

    const res = await apiFetch('/api/voices/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voiceId, text })
    });
    if (!res) return;
    const data = await res.json();
    document.getElementById('voice-test-output').textContent = data.ok
      ? `Voz: ${voiceId}\nTamano: ${data.fileSize} bytes\nTexto: ${data.text}`
      : `Error: ${data.error}\n${data.hint || ''}`;
  });
}

function populateVoiceSelect(selectId, selectedValue) {
  const select = document.getElementById(selectId);
  if (!select) return;
  const options = state.voices.length ? state.voices : [
    { id: 'es-ES-AlvaroNeural', name: 'Hombre ES' },
    { id: 'es-ES-ElviraNeural', name: 'Mujer ES' }
  ];
  select.innerHTML = options.map((v) => `<option value="${escapeHtml(v.id)}"${v.id === selectedValue ? ' selected' : ''}>${escapeHtml(v.name)}</option>`).join('');
}

async function loadSettings() {
  try {
    const res = await fetch('/api/settings');
    if (!res.ok) return;
    const settings = await res.json();
    document.getElementById('setting-model').value = settings.openrouterModel || '';
    document.getElementById('setting-threshold').value = settings.scamConfidenceThreshold || 0.7;
    document.getElementById('setting-demo-mode').checked = settings.demoModeEnabled !== false;

    populateVoiceSelect('setting-fallback-voice', settings.ttsVoiceFallback || 'es-ES-AlvaroNeural');

    renderApiKeys(settings.apiKeys || {});
    renderServicesStatus();
    loadSecurityLog();

    if (settings.usingDefaultPassword) {
      document.getElementById('default-password-banner').classList.remove('hidden');
    } else {
      document.getElementById('default-password-banner').classList.add('hidden');
    }
  } catch (_) {}
}

function renderApiKeys(keys) {
  const container = document.getElementById('api-keys-status');
  const labels = {
    OPENROUTER_API_KEY: 'OpenRouter',
    GROQ_API_KEY: 'Groq',
    TWILIO_ACCOUNT_SID: 'Twilio SID',
    TWILIO_AUTH_TOKEN: 'Twilio Auth',
    TELEGRAM_BOT_TOKEN: 'Telegram Bot',
    TELEGRAM_CHAT_ID: 'Telegram Chat'
  };

  container.innerHTML = Object.entries(keys).map(([key, configured]) => `
    <div class="service-item">
      <span>${escapeHtml(labels[key] || key)}</span>
      <span class="badge small ${configured ? 'accent' : 'muted'}">${configured ? 'Configurada' : 'No configurada'}</span>
    </div>
  `).join('');
}

async function renderServicesStatus() {
  const container = document.getElementById('services-status');
  try {
    const res = await fetch('/health');
    if (!res.ok) return;
    const data = await res.json();
    const services = data.services || {};
    container.innerHTML = Object.entries(services).map(([name, status]) => `
      <div class="service-item">
        <span>${escapeHtml(name)}</span>
        <span class="badge small ${status === 'connected' ? 'accent' : status === 'error' ? 'danger' : 'muted'}">${escapeHtml(status)}</span>
      </div>
    `).join('');
  } catch (_) {
    container.innerHTML = '<p class="empty-msg">No se pudo obtener el estado.</p>';
  }
}

async function loadSecurityLog() {
  try {
    const res = await fetch('/api/security-log');
    if (!res.ok) return;
    const entries = await res.json();
    const container = document.getElementById('security-log-list');
    if (!entries.length) {
      container.innerHTML = '<p class="empty-msg">No hay eventos registrados.</p>';
      return;
    }
    container.innerHTML = entries.map((e) => `
      <div class="log-item">
        <span class="log-time">${new Date(e.timestamp).toLocaleString('es-ES')}</span>
        <span class="log-event">${escapeHtml(e.event)}</span>
      </div>
    `).join('');
  } catch (_) {}
}

function setupSettingsForm() {
  document.getElementById('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = {
      openrouterModel: document.getElementById('setting-model').value,
      scamConfidenceThreshold: parseFloat(document.getElementById('setting-threshold').value),
      ttsVoiceFallback: document.getElementById('setting-fallback-voice').value,
      demoModeEnabled: document.getElementById('setting-demo-mode').checked
    };
    await apiFetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    loadSettings();
  });
}

setupTheme();
setupTabs();
setupDemoButtons();
setupPersonaForm();
setupPrompts();
setupVoiceTest();
setupSettingsForm();
connectEvents();
pollStats();
loadCsrfToken();

window.addEventListener('beforeunload', closeEventsConnection);
window.addEventListener('pagehide', closeEventsConnection);

setInterval(() => {
  state.uptime += 1;
  renderCounters();
  updateActiveDurations();
}, 1000);

setInterval(() => {
  pollStats();
}, 5000);
