const socket = io();

const state = {
  code: null,
  name: null,
  isHost: false,
  players: [],
  game: null,
  isArtist: false,
  view: 'welcome',
  drawStrokes: [],
  brush: { color: '#000000', size: 6, mode: 'pen' },
  canvasBg: '#ffffff',
  drawRoundInfo: null,
  drawPrompts: ['Confetti cannon', 'DJ robot', 'Midnight kiss cam', 'Floating disco ball', 'Champagne tower', 'Sparkler dance'],
  useRandomPrompts: false
};

const els = {
  welcome: document.getElementById('welcome'),
  lobby: document.getElementById('lobby'),
  game: document.getElementById('game-area'),
  gameContent: document.getElementById('game-content'),
  hostPanel: document.getElementById('host-panel'),
  configArea: document.getElementById('config-area'),
  players: document.getElementById('players'),
  lobbyCode: document.getElementById('lobby-code'),
  playerName: document.getElementById('player-name'),
  hostBadge: document.getElementById('host-badge'),
  nonHostNote: document.getElementById('nonhost-note'),
  toast: document.getElementById('toast')
};

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  setTimeout(() => els.toast.classList.add('hidden'), 2400);
}

function swapView(view) {
  state.view = view;
  els.welcome.classList.toggle('hidden', view !== 'welcome');
  els.lobby.classList.toggle('hidden', view !== 'lobby');
  els.game.classList.toggle('hidden', view !== 'game');
}

function attachCountdown(el, deadline) {
  if (!deadline) return () => {};
  const span = el.querySelector('.countdown');
  const tick = () => {
    const left = Math.max(0, deadline - Date.now());
    if (span) span.textContent = `${Math.ceil(left / 1000)}s`;
    if (left <= 0) clearInterval(interval);
  };
  const interval = setInterval(tick, 500);
  tick();
  return () => clearInterval(interval);
}

function renderPlayers() {
  els.players.innerHTML = '';
  const sorted = [...state.players].sort((a, b) => b.score - a.score);
  sorted.forEach((p, idx) => {
    const div = document.createElement('div');
    div.className = 'player';
    const crown = idx === 0 ? '🏆 ' : '';
    div.innerHTML = `<div style="display:flex;align-items:center;"><span class="dot" style="background:${p.color}"></span>${crown}${p.name}</div><strong>${p.score ?? 0}</strong>`;
    els.players.appendChild(div);
  });
}

function renderDrawBuilder() {
  const box = document.createElement('div');
  box.className = 'config-box';
  box.innerHTML = `
    <h4>Sketch Charades</h4>
    <p class="hint">One artist, everyone guesses. Rotate artists each round.</p>
    <label>Custom prompts (comma or new line)</label>
    <textarea id="draw-prompts">${state.drawPrompts.join('\n')}</textarea>
    <label>Rounds (default auto)</label>
    <input id="draw-rounds" type="number" min="1" max="12" placeholder="auto" />
    <label class="inline"><input id="use-random-prompts" type="checkbox" ${state.useRandomPrompts ? 'checked' : ''}/> Use funny random prompts for me</label>
    <button id="start-draw">Start Sketch Charades</button>
  `;
  box.querySelector('#start-draw').addEventListener('click', () => {
    const promptsText = box.querySelector('#draw-prompts').value;
    const rounds = parseInt(box.querySelector('#draw-rounds').value, 10);
    const prompts = promptsText.split(/[\n,]/).map((p) => p.trim()).filter(Boolean);
    const useRandomPrompts = box.querySelector('#use-random-prompts').checked;
    socket.emit('startGame', { code: state.code, gameType: 'draw', payload: { prompts, rounds: Number.isFinite(rounds) ? rounds : undefined, useRandomPrompts } }, (res) => {
      if (!res?.ok) showToast(res?.message || 'Could not start');
      else swapView('game');
    });
  });
  return box;
}

function renderConfig(game) {
  els.configArea.innerHTML = '';
  if (game === 'draw') els.configArea.appendChild(renderDrawBuilder());
}

function renderHostPanel() {
  els.hostPanel.classList.toggle('hidden', !state.isHost);
  els.nonHostNote.classList.toggle('hidden', state.isHost);
  if (state.isHost) renderConfig('draw');
}

function renderLobby() {
  els.lobbyCode.textContent = state.code || '----';
  els.playerName.textContent = state.name || '';
  els.hostBadge.classList.toggle('hidden', !state.isHost);
  renderPlayers();
  renderHostPanel();
}

let canvas, ctx, drawing = false, lastPos = null;
let drawStrokes = [];

function renderScoreList(target) {
  target.innerHTML = '';
  [...state.players].sort((a, b) => b.score - a.score).forEach((p, idx) => {
    const card = document.createElement('div');
    card.className = 'player';
    const crown = idx === 0 ? '🏆 ' : '';
    card.innerHTML = `<div style="display:flex;align-items:center;"><span class="dot" style="background:${p.color}"></span>${crown}${p.name}</div><strong>${p.score}</strong>`;
    target.appendChild(card);
  });
}

function repaintCanvas() {
  if (!ctx || !canvas) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawStrokes.forEach((s) => {
    drawStroke(s, false);
  });
}

function setupCanvas(isArtist) {
  canvas = document.createElement('canvas');
  canvas.width = 1400;
  canvas.height = 840;
  ctx = canvas.getContext('2d');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = state.brush.size;
  ctx.strokeStyle = state.brush.color;
  canvas.style.backgroundColor = state.canvasBg || '#ffffff';

  if (isArtist) {
    const startDraw = (e) => {
      drawing = true;
      lastPos = getPos(e);
    };
    const endDraw = () => { drawing = false; };
    const getPos = (e) => {
      const rect = canvas.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      return { x: ((clientX - rect.left) / rect.width) * canvas.width, y: ((clientY - rect.top) / rect.height) * canvas.height };
    };
    const move = (e) => {
      if (!drawing) return;
      const pos = getPos(e);
      const mode = state.brush.mode || 'pen';
      const stroke = {
        x0: lastPos.x,
        y0: lastPos.y,
        x1: pos.x,
        y1: pos.y,
        color: mode === 'eraser' ? '#0f111f' : state.brush.color,
        size: state.brush.size,
        mode
      };
      drawStroke(stroke, true);
      lastPos = pos;
      e.preventDefault();
    };
    canvas.addEventListener('mousedown', startDraw);
    canvas.addEventListener('touchstart', startDraw);
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('mouseup', endDraw);
    window.addEventListener('touchend', endDraw);
  }
  return canvas;
}

function drawStroke(stroke, emit) {
  const mode = stroke.mode || 'pen';
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = stroke.size || 4;
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';

  if (mode === 'marker') {
    ctx.globalAlpha = 0.55;
  }
  if (mode === 'neon') {
    ctx.shadowColor = stroke.color || '#fff';
    ctx.shadowBlur = 14;
  }
  if (mode === 'eraser') {
    ctx.strokeStyle = state.canvasBg || '#ffffff';
  } else {
    ctx.strokeStyle = stroke.color || '#fff';
  }

  if (mode === 'spray') {
    const dots = 12;
    for (let i = 0; i < dots; i += 1) {
      const t = i / dots;
      const px = stroke.x0 + (stroke.x1 - stroke.x0) * t;
      const py = stroke.y0 + (stroke.y1 - stroke.y0) * t;
      const r = (stroke.size || 4) * 1.4;
      const angle = Math.random() * Math.PI * 2;
      const dist = Math.random() * r;
      const dx = Math.cos(angle) * dist;
      const dy = Math.sin(angle) * dist;
      ctx.beginPath();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.globalAlpha = 0.8;
      ctx.arc(px + dx, py + dy, (stroke.size || 4) * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.beginPath();
    ctx.moveTo(stroke.x0, stroke.y0);
    ctx.lineTo(stroke.x1, stroke.y1);
    ctx.stroke();
  }

  ctx.restore();

  drawStrokes.push(stroke);
  if (emit) {
    socket.emit('drawStroke', { code: state.code, stroke });
  }
}

function renderDrawRound({ artist, round, total, deadline, strokes = [], bgColor }) {
  state.isArtist = false;
  state.canvasBg = bgColor || '#ffffff';
  state.drawRoundInfo = { round, total, deadline };
  drawStrokes = [...strokes];
  const wrap = document.createElement('div');
  wrap.className = 'game-stage';
  wrap.innerHTML = `<p class="eyebrow">Round ${round}/${total}</p><h2 class="floaty">${artist} is drawing...</h2><p class="hint">Guess quickly! <span class="countdown"></span></p>`;

  const play = document.createElement('div');
  play.className = 'play-area';

  const canvasCol = document.createElement('div');
  canvasCol.className = 'canvas-col';
  const canvasHolder = document.createElement('div');
  canvasHolder.appendChild(setupCanvas(false));
  repaintCanvas();
  canvasCol.appendChild(canvasHolder);
  play.appendChild(canvasCol);

  const side = document.createElement('div');
  side.className = 'side-col';

  const chat = document.createElement('div');
  chat.className = 'chat';
  chat.id = 'guess-feed';
  side.appendChild(chat);

  const guessRow = document.createElement('div');
  guessRow.className = 'row';
  guessRow.innerHTML = `<input id="guess-input" placeholder="Guess the drawing..." /><button id="guess-btn">Send guess</button>`;
  guessRow.querySelector('#guess-btn').addEventListener('click', () => {
    const val = guessRow.querySelector('#guess-input').value;
    if (val.trim()) {
      socket.emit('sendGuess', { code: state.code, guess: val });
      guessRow.querySelector('#guess-input').value = '';
    }
  });
  side.appendChild(guessRow);

  if (state.isHost) {
    const controls = document.createElement('div');
    controls.className = 'row';
    controls.innerHTML = `<button class="secondary" id="skip-draw">Skip round</button>`;
    controls.querySelector('#skip-draw').addEventListener('click', () => socket.emit('skipDraw', { code: state.code }));
    side.appendChild(controls);
  }

  const board = document.createElement('div');
  board.className = 'players players-board';
  renderScoreList(board);
  side.appendChild(board);

  play.appendChild(side);
  wrap.appendChild(play);

  els.gameContent.innerHTML = '';
  els.gameContent.appendChild(wrap);
  attachCountdown(wrap, deadline);
}

function renderArtistView(prompt, roundInfo) {
  state.isArtist = true;
  state.canvasBg = roundInfo.bgColor || '#ffffff';
  drawStrokes = [];
  const wrap = document.createElement('div');
  wrap.className = 'game-stage';
  wrap.innerHTML = `<p class="eyebrow">Round ${roundInfo.round}/${roundInfo.total}</p><h2 class="floaty">You draw:</h2><div class="pill">${prompt}</div><p class="hint">Keep it quick! <span class="countdown"></span></p>`;

  const play = document.createElement('div');
  play.className = 'play-area';

  const canvasCol = document.createElement('div');
  canvasCol.className = 'canvas-col';
  const canvasHolder = document.createElement('div');
  canvasHolder.appendChild(setupCanvas(true));
  canvasCol.appendChild(canvasHolder);
  play.appendChild(canvasCol);

  const side = document.createElement('div');
  side.className = 'side-col';

  const controls = document.createElement('div');
  controls.className = 'tool-row';
  controls.innerHTML = `
    <div class="palette">
      ${['#000000', '#ffffff', '#ff6b6b', '#ffd166', '#06d6a0', '#4ecdc4', '#1a8fe3', '#c77dff', '#0f111f'].map((c) => `<button class="chip" data-color="${c}" style="background:${c};"></button>`).join('')}
    </div>
    <div class="mode-row">
      <button class="mode-btn" data-mode="pen">Pen</button>
      <button class="mode-btn" data-mode="neon">Neon</button>
      <button class="mode-btn" data-mode="marker">Marker</button>
      <button class="mode-btn" data-mode="spray">Spray</button>
      <button class="mode-btn" data-mode="eraser">Eraser</button>
    </div>
    <div class="size-buttons" id="size-buttons">
      ${[3, 6, 10, 14, 20].map((s) => `<button class="size-btn" data-size="${s}"><span class="dot" style="width:${s / 2 + 4}px;height:${s / 2 + 4}px;"></span></button>`).join('')}
    </div>
    <div class="mode-row">
      <span class="eyebrow">Canvas</span>
      ${['#ffffff', '#fff8e1', '#e6f7ff', '#ffe6f2'].map((c) => `<button class="chip-button" data-bg="${c}" style="background:${c};color:#000;">${c === '#ffffff' ? 'White' : 'Tint'}</button>`).join('')}
    </div>
    <div class="row">
      <button class="secondary" id="undo-stroke">Undo</button>
      <button class="secondary" id="clear-canvas">Clear</button>
    </div>
  `;
  controls.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.brush.color = chip.dataset.color;
      ctx.strokeStyle = state.brush.color;
    });
  });
  const modeButtons = controls.querySelectorAll('.mode-btn');
  const setMode = (mode) => {
    state.brush.mode = mode;
    modeButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.mode === mode));
  };
  modeButtons.forEach((btn) => btn.addEventListener('click', () => setMode(btn.dataset.mode)));
  setMode(state.brush.mode || 'pen');

  const sizeButtons = controls.querySelectorAll('.size-btn');
  const setSize = (size) => {
    state.brush.size = size;
    ctx.lineWidth = size;
    sizeButtons.forEach((b) => b.classList.toggle('active', Number(b.dataset.size) === size));
  };
  sizeButtons.forEach((btn) => btn.addEventListener('click', () => setSize(Number(btn.dataset.size))));
  setSize(state.brush.size || 6);

  controls.querySelectorAll('.chip-button[data-bg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const color = btn.dataset.bg;
      state.canvasBg = color;
      canvas.style.backgroundColor = color;
      repaintCanvas();
      socket.emit('setCanvasBg', { code: state.code, color });
    });
  });

  controls.querySelector('#clear-canvas').addEventListener('click', () => {
    drawStrokes = [];
    repaintCanvas();
    socket.emit('clearCanvas', { code: state.code });
  });
  controls.querySelector('#undo-stroke').addEventListener('click', () => {
    socket.emit('undoStroke', { code: state.code });
  });
  side.appendChild(controls);

  const board = document.createElement('div');
  board.className = 'players players-board';
  renderScoreList(board);
  side.appendChild(board);

  play.appendChild(side);
  wrap.appendChild(play);

  els.gameContent.innerHTML = '';
  els.gameContent.appendChild(wrap);
  attachCountdown(wrap, roundInfo.deadline);
  canvas.style.backgroundColor = state.canvasBg;
}

function renderResultsBoard(scores = []) {
  const wrap = document.createElement('div');
  wrap.className = 'game-stage';
  wrap.innerHTML = `<h2>Sketch Showdown Results</h2><p class="hint">Most points by fastest correct guesses.</p>`;
  const list = document.createElement('div');
  list.className = 'players';
  scores.sort((a, b) => b.score - a.score).forEach((p, idx) => {
    const card = document.createElement('div');
    card.className = 'player';
    const medal = idx === 0 ? '🥇 ' : idx === 1 ? '🥈 ' : idx === 2 ? '🥉 ' : '';
    card.innerHTML = `<div style="display:flex;align-items:center;"><span class="dot" style="background:${p.color}"></span>${medal}${p.name}</div><strong>${p.score}</strong>`;
    list.appendChild(card);
  });
  wrap.appendChild(list);
  const back = document.createElement('button');
  back.className = 'secondary';
  back.textContent = 'Return to lobby';
  back.addEventListener('click', () => swapView('lobby'));
  wrap.appendChild(back);
  els.gameContent.innerHTML = '';
  els.gameContent.appendChild(wrap);
}

// Socket events
socket.on('roomData', (data) => {
  state.code = data.code;
  state.players = data.players || [];
  state.isHost = data.hostId === socket.id;
  state.game = data.game;
  renderLobby();
  const shouldShowLobby = state.view === 'welcome' || (state.view !== 'game' && (!data.game || data.game.state === 'finished'));
  if (shouldShowLobby) swapView('lobby');
});

socket.on('drawRound', (payload) => {
  swapView('game');
  renderDrawRound(payload);
});

socket.on('drawPrompt', (payload) => {
  swapView('game');
  state.canvasBg = payload.bgColor || '#ffffff';
  renderArtistView(payload.prompt, state.drawRoundInfo ? { ...state.drawRoundInfo, deadline: payload.deadline, bgColor: payload.bgColor } : { round: 1, total: 1, deadline: payload.deadline, bgColor: payload.bgColor });
});

socket.on('drawingStroke', (stroke) => {
  if (stroke.socketId === socket.id && state.isArtist) return; // avoid double-painting your own strokes
  if (ctx) drawStroke(stroke, false);
});

socket.on('clearCanvas', () => {
  drawStrokes = [];
  if (ctx && canvas) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvas.style.backgroundColor = state.canvasBg || '#ffffff';
  }
});

socket.on('undoStroke', ({ strokes }) => {
  drawStrokes = strokes || [];
  repaintCanvas();
});

socket.on('drawState', ({ strokes }) => {
  drawStrokes = strokes || [];
  repaintCanvas();
});

socket.on('canvasBgChange', ({ color }) => {
  state.canvasBg = color || '#ffffff';
  if (canvas) {
    canvas.style.backgroundColor = state.canvasBg;
  }
  repaintCanvas();
});

socket.on('guessEcho', ({ player, guess, correct }) => {
  const feed = document.getElementById('guess-feed');
  if (feed) {
    const div = document.createElement('div');
    div.textContent = correct ? `${player}: ⭐️ correct!` : `${player}: ${guess}`;
    feed.appendChild(div);
    feed.scrollTop = feed.scrollHeight;
  }
});

socket.on('guessResult', ({ prompt, success, player, scores }) => {
  const msg = success ? `${player} nailed it!` : 'Time is up!';
  showToast(`${msg} Prompt was "${prompt}".`);
  if (scores) {
    state.players = scores;
    document.querySelectorAll('.players-board').forEach(renderScoreList);
  }
});

socket.on('drawEnd', ({ scores }) => {
  renderResultsBoard(scores);
  swapView('game');
});

socket.on('scoreUpdate', ({ scores }) => {
  if (scores) {
    state.players = scores;
    document.querySelectorAll('.players-board').forEach(renderScoreList);
    renderPlayers();
  }
});

// Lobby actions
document.getElementById('create-room').addEventListener('click', () => {
  const name = document.getElementById('host-name').value.trim();
  const useRandomPrompts = document.getElementById('random-prompts').checked;
  socket.emit('createRoom', { name, useRandomPrompts }, (res) => {
    if (res?.ok) {
      state.name = name || 'Host';
      state.code = res.code;
      state.isHost = true;
      state.useRandomPrompts = useRandomPrompts;
      swapView('lobby');
    }
  });
});

document.getElementById('join-room').addEventListener('click', () => {
  const name = document.getElementById('join-name').value.trim();
  const code = document.getElementById('room-code').value.trim().toUpperCase();
  socket.emit('joinRoom', { name, code }, (res) => {
    if (!res?.ok) {
      showToast(res?.message || 'Could not join');
      return;
    }
    state.name = name;
    state.code = code;
    state.isHost = res.host;
    swapView('lobby');
  });
});

document.querySelectorAll('.game-card').forEach((card) => {
  card.addEventListener('click', () => {
    const game = card.dataset.game;
    renderConfig(game);
  });
});

// Global key helpers
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && document.activeElement?.id === 'guess-input') {
    document.getElementById('guess-btn')?.click();
  }
});

swapView('welcome');

