const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');
const axios = require('axios');
const { spawn } = require('child_process');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 3000;

const DATA_DIR = path.join(__dirname, '..', 'data');
const AGENTS_FILE = path.join(DATA_DIR, 'agents.json');
const RAG_DIR = path.join(DATA_DIR, 'rag');
const TEMP_DIR = path.join(__dirname, '..', 'tmp');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}
if (!fs.existsSync(RAG_DIR)) {
  fs.mkdirSync(RAG_DIR, { recursive: true });
}
if (!fs.existsSync(AGENTS_FILE)) {
  fs.writeFileSync(AGENTS_FILE, '[]', 'utf8');
}

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, TEMP_DIR),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, unique + path.extname(file.originalname || '.webm'));
  }
});
const upload = multer({ storage });

async function readAgents() {
  const raw = await fsp.readFile(AGENTS_FILE, 'utf8');
  return JSON.parse(raw || '[]');
}

async function writeAgents(agents) {
  await fsp.writeFile(AGENTS_FILE, JSON.stringify(agents, null, 2), 'utf8');
}

app.get('/api/agents', async (req, res) => {
  try {
    const agents = await readAgents();
    res.json(agents);
  } catch (err) {
    res.status(500).json({ error: 'Failed to read agents' });
  }
});

app.post('/api/agents', async (req, res) => {
  try {
    const { name, prompt, voiceStyle, language } = req.body || {};
    if (!name || !prompt) {
      return res.status(400).json({ error: 'name and prompt are required' });
    }
    const agents = await readAgents();
    const id = Date.now().toString();
    const agent = { id, name, prompt, voiceStyle: voiceStyle || 'default', language: language || 'en' };
    agents.push(agent);
    await writeAgents(agents);
    res.json(agent);
  } catch (err) {
    res.status(500).json({ error: 'Failed to create agent' });
  }
});

app.put('/api/agents/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { name, prompt, voiceStyle, language } = req.body || {};
    const agents = await readAgents();
    const idx = agents.findIndex(a => a.id === id);
    if (idx === -1) return res.status(404).json({ error: 'Agent not found' });
    agents[idx] = {
      ...agents[idx],
      ...(name ? { name } : {}),
      ...(prompt ? { prompt } : {}),
      ...(voiceStyle ? { voiceStyle } : {}),
      ...(language ? { language } : {})
    };
    await writeAgents(agents);
    res.json(agents[idx]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update agent' });
  }
});

app.delete('/api/agents/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const agents = await readAgents();
    const next = agents.filter(a => a.id !== id);
    if (next.length === agents.length) {
      return res.status(404).json({ error: 'Agent not found' });
    }
    await writeAgents(next);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete agent' });
  }
});

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    let stdout = '';
    let stderr = '';
    const timeoutMs = options.timeoutMs || 120000;
    const timer = setTimeout(() => {
      stderr += `\nCommand timed out after ${timeoutMs}ms`;
      try {
        child.kill('SIGKILL');
      } catch (e) {}
    }, timeoutMs);
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr || `Command failed: ${command} ${args.join(' ')}`));
    });
  });
}

async function transcribeWithWhisper(audioPath, language) {
  const pythonCmd = process.env.PYTHON_CMD || 'python';
  const scriptPath = path.join(__dirname, '..', 'stt_faster_whisper.py');
  const args = [scriptPath, audioPath, language || ''];
  const { stdout } = await runCommand(pythonCmd, args, { shell: true, timeoutMs: 120000 });
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch (e) {
    throw new Error('Failed to parse STT output: ' + e.message);
  }
  if (!parsed || typeof parsed.text !== 'string') {
    throw new Error('STT returned no text');
  }
  return parsed.text.trim();
}

async function chatWithOllama(agentPrompt, userText) {
  const model = process.env.OLLAMA_MODEL || 'llama3.2:latest';
  const url = process.env.OLLAMA_URL || 'http://localhost:11434/api/chat';
  const systemPrompt = agentPrompt;
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userText }
  ];
  const resp = await axios.post(url, { model, messages, stream: false });
  const data = resp.data;
  if (data && data.message && data.message.content) {
    return data.message.content.trim();
  }
  if (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) {
    return data.choices[0].message.content.trim();
  }
  return JSON.stringify(data);
}

async function ttsWithCoqui(text, voiceStyle, language) {
  const pythonCmd = process.env.PYTHON_CMD || 'python';
  const scriptPath = path.join(__dirname, '..', 'tts_pyttsx3.py');
  const outFile = path.join(TEMP_DIR, 'tts-' + Date.now() + '.wav');
  const args = [scriptPath, outFile, text];
  await runCommand(pythonCmd, args, { shell: true, timeoutMs: 120000 });
  return outFile;
}

app.get('/api/rag/docs', async (req, res) => {
  try {
    const files = await fsp.readdir(RAG_DIR);
    res.json(files.map(name => ({ name })));
  } catch (err) {
    res.status(500).json({ error: 'Failed to list documents' });
  }
});

const ragUpload = multer({ dest: RAG_DIR });

app.post('/api/rag/upload', ragUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'file is required' });
    }
    res.json({ name: req.file.originalname, storedAs: req.file.filename });
  } catch (err) {
    res.status(500).json({ error: 'Failed to upload document', details: err.message });
  }
});

app.post('/api/chat', async (req, res) => {
  try {
    const { agentId, text } = req.body || {};
    if (!agentId || !text) {
      return res.status(400).json({ error: 'agentId and text are required' });
    }
    const agents = await readAgents();
    const agent = agents.find(a => a.id === agentId);
    if (!agent) {
      return res.status(404).json({ error: 'Agent not found' });
    }
    const responseText = await chatWithOllama(agent.prompt, text);
    res.json({ responseText });
  } catch (err) {
    console.error('Chat failed:', err.message);
    res.status(500).json({ error: 'Chat failed', details: err.message });
  }
});

app.post('/api/converse', upload.single('audio'), async (req, res) => {
  const cleanup = async (paths) => {
    await Promise.all(paths.map(async p => {
      if (!p) return;
      try { await fsp.unlink(p); } catch (e) {}
    }));
  };

  let audioPath, ttsPath;

  try {
    const agentId = req.body.agentId;
    if (!agentId) {
      return res.status(400).json({ error: 'agentId is required' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'audio file is required' });
    }
    audioPath = req.file.path;
    const agents = await readAgents();
    const agent = agents.find(a => a.id === agentId);
    if (!agent) {
      return res.status(404).json({ error: 'Agent not found' });
    }

    const userText = await transcribeWithWhisper(audioPath, agent.language);
    if (!userText) {
      return res.status(500).json({ error: 'Transcription failed' });
    }

    const responseText = await chatWithOllama(agent.prompt, userText);

    const ttsText = responseText;
    ttsPath = await ttsWithCoqui(ttsText, agent.voiceStyle, agent.language);

    res.setHeader('Content-Type', 'audio/wav');
    const stream = fs.createReadStream(ttsPath);
    stream.on('close', () => {
      cleanup([audioPath, ttsPath]).catch(() => {});
    });
    stream.pipe(res);
  } catch (err) {
    console.error('Conversation failed:', err.message);
    await cleanup([audioPath, ttsPath]);
    res.status(500).json({ error: 'Conversation failed', details: err.message });
  }
});

app.listen(port, () => {
  console.log(`Server listening on http://localhost:${port}`);
});
