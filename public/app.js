const agentSelect = document.getElementById('agent-select');
const refreshAgentsBtn = document.getElementById('refresh-agents');
const createAgentBtn = document.getElementById('create-agent');
const agentNameInput = document.getElementById('agent-name');
const agentPromptInput = document.getElementById('agent-prompt');
const agentVoiceInput = document.getElementById('agent-voice');
const agentLangInput = document.getElementById('agent-lang');
const recordingStatus = document.getElementById('recording-status');
const notificationsEl = document.getElementById('notifications');
const playbackEl = document.getElementById('playback');
const activeAgentLabel = document.getElementById('active-agent-label');
const chatHistoryEl = document.getElementById('chat-history');
const chatInputEl = document.getElementById('chat-input');
const sendTextBtn = document.getElementById('send-text');
const startRecordingBtn = document.getElementById('start-recording');
const stopRecordingBtn = document.getElementById('stop-recording');
const navAgents = document.getElementById('nav-agents');
const navRag = document.getElementById('nav-rag');
const navVoices = document.getElementById('nav-voices');
const navSettings = document.getElementById('nav-settings');
const agentPane = document.getElementById('agent-pane');
const ragPane = document.getElementById('rag-pane');
const voicesPane = document.getElementById('voices-pane');
const settingsPane = document.getElementById('settings-pane');
const ragFileInput = document.getElementById('rag-file');
const ragUploadBtn = document.getElementById('rag-upload-btn');
const ragDocList = document.getElementById('rag-doc-list');
const ragEmptyNote = document.getElementById('rag-empty-note');

let mediaRecorder = null;
let recordedChunks = [];

function showToast(type, message) {
  const el = document.createElement('div');
  el.className = 'toast ' + (type === 'error' ? 'error' : 'success');
  el.textContent = message;
  notificationsEl.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4000);
}

async function loadAgents() {
  try {
    const res = await fetch('/api/agents');
    if (!res.ok) throw new Error('Failed to load agents');
    const agents = await res.json();
    agentSelect.innerHTML = '';
    if (!agents.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No agents yet';
      agentSelect.appendChild(opt);
      return;
    }
    for (const a of agents) {
      const opt = document.createElement('option');
      opt.value = a.id;
      opt.textContent = a.name + ' [' + (a.language || 'en') + ']';
      agentSelect.appendChild(opt);
    }
    const first = agents[0];
    if (first) {
      activeAgentLabel.textContent = first.name;
    }
  } catch (err) {
    showToast('error', err.message || 'Failed to load agents');
  }
}

function setNav(active) {
  [navAgents, navRag, navVoices, navSettings].forEach(n => {
    if (!n) return;
    if (n.id === active) n.classList.add('active');
    else n.classList.remove('active');
  });
  if (active === 'nav-agents') {
    agentPane.style.display = '';
    ragPane.style.display = 'none';
    voicesPane.style.display = 'none';
    settingsPane.style.display = 'none';
  } else if (active === 'nav-rag') {
    agentPane.style.display = 'none';
    ragPane.style.display = '';
    voicesPane.style.display = 'none';
    settingsPane.style.display = 'none';
  } else if (active === 'nav-voices') {
    agentPane.style.display = 'none';
    ragPane.style.display = 'none';
    voicesPane.style.display = '';
    settingsPane.style.display = 'none';
  } else if (active === 'nav-settings') {
    agentPane.style.display = 'none';
    ragPane.style.display = 'none';
    voicesPane.style.display = 'none';
    settingsPane.style.display = '';
  }
}

refreshAgentsBtn.addEventListener('click', () => {
  loadAgents();
});

if (navAgents && navRag) {
  navAgents.addEventListener('click', () => setNav('nav-agents'));
  navRag.addEventListener('click', () => setNav('nav-rag'));
}

if (navVoices) {
  navVoices.addEventListener('click', () => setNav('nav-voices'));
}

if (navSettings) {
  navSettings.addEventListener('click', () => setNav('nav-settings'));
}

createAgentBtn.addEventListener('click', async () => {
  try {
    const name = agentNameInput.value.trim();
    const prompt = agentPromptInput.value.trim();
    const voiceStyle = agentVoiceInput.value.trim();
    const language = agentLangInput.value.trim() || 'en';
    if (!name || !prompt) {
      showToast('error', 'Name and prompt are required');
      return;
    }
    const res = await fetch('/api/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, prompt, voiceStyle, language })
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.error || 'Failed to create agent');
    }
    await loadAgents();
    showToast('success', 'Agent saved');
  } catch (err) {
    showToast('error', err.message || 'Failed to save agent');
  }
});

agentSelect.addEventListener('change', () => {
  const selected = agentSelect.options[agentSelect.selectedIndex];
  if (selected && selected.value) {
    activeAgentLabel.textContent = selected.textContent;
  } else {
    activeAgentLabel.textContent = 'No agent selected';
  }
});

function appendMessage(role, text) {
  const div = document.createElement('div');
  div.className = 'msg ' + (role === 'user' ? 'msg-user' : 'msg-agent');
  const strong = document.createElement('span');
  strong.className = 'msg-role';
  strong.textContent = role === 'user' ? 'You:' : 'Agent:';
  const span = document.createElement('span');
  span.textContent = text;
  div.appendChild(strong);
  div.appendChild(span);
  chatHistoryEl.appendChild(div);
  chatHistoryEl.scrollTop = chatHistoryEl.scrollHeight;
}

async function sendTextMessage() {
  const agentId = agentSelect.value;
  if (!agentId) {
    showToast('error', 'Select an agent first');
    return;
  }
  const text = chatInputEl.value.trim();
  if (!text) return;
  chatInputEl.value = '';
  appendMessage('user', text);
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId, text })
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.error || 'Chat failed');
    }
    const data = await res.json();
    if (data && data.responseText) {
      appendMessage('agent', data.responseText);
    }
  } catch (err) {
    showToast('error', err.message || 'Chat failed');
  }
}

sendTextBtn.addEventListener('click', sendTextMessage);
chatInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendTextMessage();
  }
});

async function startRecording() {
  const agentId = agentSelect.value;
  if (!agentId) {
    showToast('error', 'Select an agent first');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) recordedChunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      sendRecording(agentId).catch(err => {
        showToast('error', err.message || 'Failed to send audio');
      });
    };
    mediaRecorder.start();
    startRecordingBtn.disabled = true;
    stopRecordingBtn.disabled = false;
    recordingStatus.textContent = 'Recording';
  } catch (err) {
    showToast('error', 'Microphone access denied or unavailable');
  }
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  startRecordingBtn.disabled = false;
  stopRecordingBtn.disabled = true;
  recordingStatus.textContent = 'Processing';
}

async function sendRecording(agentId) {
  if (!recordedChunks.length) {
    recordingStatus.textContent = 'Idle';
    return;
  }
  const blob = new Blob(recordedChunks, { type: 'audio/webm' });
  const form = new FormData();
  form.append('audio', blob, 'recording.webm');
  form.append('agentId', agentId);

  try {
    const res = await fetch('/api/converse', {
      method: 'POST',
      body: form
    });

    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.error || 'Conversation failed');
    }

    const contentType = res.headers.get('Content-Type') || '';
    if (contentType.includes('audio')) {
      const audioBlob = await res.blob();
      const url = URL.createObjectURL(audioBlob);
      playbackEl.src = url;
      playbackEl.style.display = 'block';
      playbackEl.play().catch(() => {});
      showToast('success', 'Response ready');
    } else {
      const json = await res.json().catch(() => ({}));
      const text = json.text || JSON.stringify(json);
      appendMessage('agent', text);
      showToast('success', 'Received text response');
    }
  } catch (err) {
    showToast('error', err.message || 'Conversation failed');
  } finally {
    recordingStatus.textContent = 'Idle';
  }
}

startRecordingBtn.addEventListener('click', startRecording);
stopRecordingBtn.addEventListener('click', stopRecording);

loadAgents();

async function loadRagDocs() {
  try {
    const res = await fetch('/api/rag/docs');
    if (!res.ok) throw new Error('Failed to load documents');
    const docs = await res.json();
    ragDocList.innerHTML = '';
    if (!docs.length) {
      if (ragEmptyNote) ragEmptyNote.style.display = '';
      return;
    }
    if (ragEmptyNote) ragEmptyNote.style.display = 'none';
    docs.forEach(d => {
      const li = document.createElement('li');
      li.textContent = d.name || d.storedAs || String(d);
      ragDocList.appendChild(li);
    });
  } catch (err) {
    showToast('error', err.message || 'Failed to load documents');
  }
}

if (ragUploadBtn) {
  ragUploadBtn.addEventListener('click', async () => {
    const file = ragFileInput && ragFileInput.files && ragFileInput.files[0];
    if (!file) {
      showToast('error', 'Choose a file to upload');
      return;
    }
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await fetch('/api/rag/upload', {
        method: 'POST',
        body: formData
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(e.error || 'Upload failed');
      }
      showToast('success', 'Document uploaded');
      ragFileInput.value = '';
      loadRagDocs();
    } catch (err) {
      showToast('error', err.message || 'Upload failed');
    }
  });
}

loadRagDocs();

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    const target = tab.getAttribute('data-tab');
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(panel => panel.classList.remove('active'));
    tab.classList.add('active');
    const panel = document.getElementById('tab-' + target);
    if (panel) panel.classList.add('active');
  });
});
