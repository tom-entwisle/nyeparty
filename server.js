const path = require('path');
const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*' }
});

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;

/**
 * room shape:
 * {
 *   code,
 *   hostId,
 *   players: { [socketId]: { id, name, color, score } },
 *   game: { type: 'quiz' | 'draw' | 'poll', state, ... },
 *   timer: NodeJS.Timeout | null
 * }
 */
const rooms = new Map();
const playerColors = ['#ff6b6b', '#ffd166', '#06d6a0', '#4ecdc4', '#1a8fe3', '#c77dff', '#f06595'];

const DEFAULT_QUIZ = [
  {
    question: 'In 2025, which artist headlined the Times Square NYE concert?',
    options: ['Dua Lipa', 'Olivia Rodrigo', 'Bad Bunny', 'Post Malone'],
    correctIndex: 1
  },
  {
    question: 'Classic Jackbox-style bluff game?',
    options: ['Fibbage', 'Tetris', 'Risk', 'Among Us'],
    correctIndex: 0
  },
  {
    question: 'What color is New Year’s Eve in Times Square?',
    options: ['Gold + Blue', 'Red + Green', 'Purple + Orange', 'White + Silver'],
    correctIndex: 0
  }
];

const DEFAULT_DRAW_PROMPTS = [
  'Fireworks over the skyline',
  'Midnight countdown clock',
  'Champagne tower',
  'Disco ball wearing sunglasses',
  'Party hat on a dog',
  'Confetti tornado',
  'Giant neon 2025',
  'Penguin in a tux singing karaoke',
  'Cat DJ with laser eyes',
  'Giraffe in roller skates',
  'Hotdog proposing to a donut',
  'UFO abducting the disco ball',
  'Banana using a selfie stick',
  'Octopus juggling champagne',
  'Snowman doing yoga',
  'Sloth on a rocket',
  'Grandma winning a dance-off',
  'Tiny dragon lighting sparklers',
  'Toaster shooting confetti',
  'Dinosaur wearing party hat',
  'Astronaut riding a unicorn'
];

const DEFAULT_POLLS = [
  { prompt: 'Pick the NYE anthem', options: ['Midnight City', 'Don’t Stop Me Now', 'Levitating', 'Dancing Queen'] },
  { prompt: 'Best party snack', options: ['Nachos', 'Pizza', 'Sushi', 'Chips + Dip'] },
  { prompt: 'After midnight plan?', options: ['More games', 'Karaoke', 'Dance-off', 'Movie + chill'] }
];

const DRAW_ROUND_TIME = 70_000;
const QUIZ_QUESTION_TIME = 28_000;
const POLL_TIME = 25_000;

const normalize = (str = '') => str.trim().toLowerCase();

function generateCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i += 1) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

function assignColor(index) {
  return playerColors[index % playerColors.length];
}

function clearTimer(room) {
  if (room.timer) {
    clearTimeout(room.timer);
    room.timer = null;
  }
}

function emitRoomData(code) {
  const room = rooms.get(code);
  if (!room) return;
  const payload = {
    code,
    hostId: room.hostId,
    players: Object.values(room.players),
    game: room.game
      ? {
          type: room.game.type,
          state: room.game.state,
          round: room.game.round,
          currentIndex: room.game.currentIndex,
          deadline: room.game.deadline
        }
      : null
  };
  io.to(code).emit('roomData', payload);
}

function removeEmptyRoom(code) {
  const room = rooms.get(code);
  if (room && Object.keys(room.players).length === 0) {
    clearTimer(room);
    rooms.delete(code);
  }
}

function setNewHost(room) {
  const ids = Object.keys(room.players);
  room.hostId = ids.length ? ids[0] : null;
}

function handleDisconnect(socket) {
  for (const [code, room] of rooms.entries()) {
    if (room.players[socket.id]) {
      delete room.players[socket.id];
      if (room.hostId === socket.id) {
        setNewHost(room);
      }
      emitRoomData(code);
      removeEmptyRoom(code);
      return;
    }
  }
}

// Quiz helpers
function revealQuiz(room, code) {
  const state = room.game;
  if (!state || state.type !== 'quiz') return;
  clearTimer(room);
  const question = state.questions[state.currentIndex];
  const tally = {};
  Object.values(state.answers).forEach((a) => {
    tally[a.answer] = (tally[a.answer] || 0) + 1;
  });
  Object.entries(state.answers).forEach(([pid, ans]) => {
    if (ans.answer === question.correctIndex) {
      room.players[pid].score += 8;
    }
  });

  state.state = 'reveal';
  io.to(code).emit('quizReveal', {
    question,
    tally,
    correctIndex: question.correctIndex,
    scores: Object.values(room.players)
  });

  room.timer = setTimeout(() => nextQuizQuestion(room, code), 4500);
}

function nextQuizQuestion(room, code) {
  clearTimer(room);
  if (!room.game || room.game.type !== 'quiz') return;
  const state = room.game;
  state.currentIndex += 1;
  state.answers = {};
  if (state.currentIndex >= state.questions.length) {
    state.state = 'finished';
    io.to(code).emit('quizEnd', { scores: Object.values(room.players) });
    emitRoomData(code);
    return;
  }

  const question = state.questions[state.currentIndex];
  state.state = 'question';
  const deadline = Date.now() + QUIZ_QUESTION_TIME;
  state.deadline = deadline;
  io.to(code).emit('quizQuestion', { question, index: state.currentIndex, total: state.questions.length, deadline });
  room.timer = setTimeout(() => revealQuiz(room, code), QUIZ_QUESTION_TIME);
}

function startQuiz(room, code, payload = {}) {
  clearTimer(room);
  const questions = Array.isArray(payload.questions) && payload.questions.length > 0 ? payload.questions : DEFAULT_QUIZ;
  const trimmed = questions
    .filter((q) => q.question && Array.isArray(q.options) && q.options.length >= 2)
    .map((q) => ({
      question: q.question.slice(0, 240),
      options: q.options.slice(0, 6).map((o) => o.slice(0, 120)),
      correctIndex: Number.isInteger(q.correctIndex) ? q.correctIndex : 0
    }));

  room.game = {
    type: 'quiz',
    state: 'question',
    questions: trimmed,
    currentIndex: -1,
    answers: {},
    deadline: null
  };
  nextQuizQuestion(room, code);
}

// Drawing helpers
function endDraw(room, code) {
  clearTimer(room);
  room.game.state = 'finished';
  io.to(code).emit('drawEnd', { scores: Object.values(room.players) });
}

function startNextDraw(room, code) {
  clearTimer(room);
  const state = room.game;
  state.round += 1;
  state.strokes = [];
  state.guessed = false;
  state.bgColor = '#ffffff';
  if (state.round > state.maxRounds) {
    endDraw(room, code);
    return;
  }
  const artistId = state.order[(state.round - 1) % state.order.length];
  const prompt = state.prompts[Math.floor(Math.random() * state.prompts.length)];
  state.currentPrompt = prompt;
  state.artistId = artistId;
  state.state = 'drawing';
  const deadline = Date.now() + DRAW_ROUND_TIME;
  state.deadline = deadline;
  io.to(code).emit('drawRound', {
    artist: room.players[artistId]?.name || 'Artist',
    round: state.round,
    total: state.maxRounds,
    deadline,
    strokes: state.strokes,
    bgColor: state.bgColor
  });
  io.to(artistId).emit('drawPrompt', { prompt, deadline, bgColor: state.bgColor });

  room.timer = setTimeout(() => {
    io.to(code).emit('guessResult', { prompt, success: false, message: 'Time is up!' });
    startNextDraw(room, code);
  }, DRAW_ROUND_TIME);
}

function startDraw(room, code, payload = {}) {
  clearTimer(room);
  const playerIds = Object.keys(room.players);
  if (playerIds.length === 0) return;
  const useRandom = payload.useRandomPrompts || room.useRandomPrompts;
  const prompts =
    (Array.isArray(payload.prompts) && payload.prompts.length > 0 && !useRandom)
      ? payload.prompts
      : DEFAULT_DRAW_PROMPTS;
  const maxRounds = payload.rounds && Number.isInteger(payload.rounds) ? Math.max(1, payload.rounds) : Math.min(6, playerIds.length * 2);
  room.game = {
    type: 'draw',
    state: 'drawing',
    prompts,
    order: playerIds,
    round: 0,
    maxRounds,
    strokes: [],
    currentPrompt: null,
    guessed: false,
    artistId: null,
    deadline: null,
    bgColor: '#ffffff'
  };
  startNextDraw(room, code);
}

// Poll helpers
function revealPoll(room, code) {
  const state = room.game;
  if (!state || state.type !== 'poll') return;
  clearTimer(room);
  const poll = state.polls[state.currentIndex];
  const votes = state.votes;
  const counts = poll.options.map((_, i) => Object.values(votes).filter((v) => v === i).length);
  const max = Math.max(...counts, 0);
  const winners = counts.map((c, i) => (c === max ? i : null)).filter((v) => v !== null);

  Object.entries(votes).forEach(([pid, val]) => {
    if (winners.includes(val)) {
      room.players[pid].score += 5;
    }
  });

  io.to(code).emit('pollReveal', { poll, counts, winners, scores: Object.values(room.players) });
  state.currentIndex += 1;
  state.votes = {};

  if (state.currentIndex >= state.polls.length) {
    state.state = 'finished';
    io.to(code).emit('pollEnd', { scores: Object.values(room.players) });
    emitRoomData(code);
    return;
  }

  room.timer = setTimeout(() => sendPoll(room, code), 4200);
}

function sendPoll(room, code) {
  clearTimer(room);
  const state = room.game;
  const poll = state.polls[state.currentIndex];
  state.state = 'polling';
  const deadline = Date.now() + POLL_TIME;
  state.deadline = deadline;
  io.to(code).emit('pollStart', { poll, index: state.currentIndex, total: state.polls.length, deadline });
  room.timer = setTimeout(() => revealPoll(room, code), POLL_TIME);
}

function startPoll(room, code, payload = {}) {
  clearTimer(room);
  const polls = Array.isArray(payload.polls) && payload.polls.length > 0 ? payload.polls : DEFAULT_POLLS;
  const cleaned = polls
    .filter((p) => p.prompt && Array.isArray(p.options) && p.options.length >= 2)
    .map((p) => ({
      prompt: p.prompt.slice(0, 200),
      options: p.options.slice(0, 5).map((o) => o.slice(0, 80))
    }));

  room.game = {
    type: 'poll',
    state: 'polling',
    polls: cleaned,
    currentIndex: 0,
    votes: {},
    deadline: null
  };
  sendPoll(room, code);
}

function sendGameSnapshot(socket, room) {
  if (!room.game) return;
  const code = room.code;
  const game = room.game;
  if (game.type === 'quiz') {
    const question = game.questions[game.currentIndex] || game.questions[0];
    if (question && game.state === 'question') {
      const deadline = game.deadline || Date.now() + QUIZ_QUESTION_TIME;
      socket.emit('quizQuestion', { question, index: game.currentIndex, total: game.questions.length, deadline });
    }
  }
  if (game.type === 'draw') {
    const artistName = room.players[game.artistId]?.name || 'Artist';
    socket.emit('drawRound', {
      artist: artistName,
      round: game.round,
      total: game.maxRounds,
      deadline: game.deadline || Date.now() + DRAW_ROUND_TIME,
      strokes: game.strokes || [],
      bgColor: game.bgColor || '#ffffff'
    });
    if (socket.id === game.artistId && game.currentPrompt) {
      socket.emit('drawPrompt', { prompt: game.currentPrompt, deadline: game.deadline || Date.now() + DRAW_ROUND_TIME, bgColor: game.bgColor || '#ffffff' });
    }
    if (game.strokes?.length) {
      socket.emit('drawState', { strokes: game.strokes });
    }
  }
  if (game.type === 'poll') {
    const poll = game.polls[game.currentIndex];
    if (poll && game.state === 'polling') {
      const deadline = game.deadline || Date.now() + POLL_TIME;
      socket.emit('pollStart', { poll, index: game.currentIndex, total: game.polls.length, deadline });
    }
  }
}

io.on('connection', (socket) => {
  socket.on('createRoom', ({ name, useRandomPrompts }, cb = () => {}) => {
    const playerName = name?.trim() || 'Host';
    const code = generateCode();
    const room = {
      code,
      hostId: socket.id,
      players: {},
      game: null,
      timer: null,
      useRandomPrompts: !!useRandomPrompts
    };
    room.players[socket.id] = { id: socket.id, name: playerName, color: assignColor(0), score: 0 };
    rooms.set(code, room);
    socket.join(code);
    cb({ ok: true, code, host: true });
    emitRoomData(code);
  });

  socket.on('joinRoom', ({ code, name }, cb = () => {}) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) {
      cb({ ok: false, message: 'Room not found' });
      return;
    }
    const playerName = name?.trim();
    if (!playerName) {
      cb({ ok: false, message: 'Name required' });
      return;
    }
    if (room.players[socket.id]) {
      cb({ ok: true, code: room.code, host: room.hostId === socket.id });
      return;
    }
    const color = assignColor(Object.keys(room.players).length);
    room.players[socket.id] = { id: socket.id, name: playerName.slice(0, 22), color, score: 0 };
    socket.join(room.code);
    cb({ ok: true, code: room.code, host: room.hostId === socket.id });
    emitRoomData(room.code);
    sendGameSnapshot(socket, room);
  });

  socket.on('startGame', ({ code, gameType, payload }, cb = () => {}) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return cb({ ok: false, message: 'Room missing' });
    if (room.hostId !== socket.id) return cb({ ok: false, message: 'Only host can start' });

    startDraw(room, code.toUpperCase(), payload);
    cb({ ok: true });
    emitRoomData(code);
  });

  socket.on('submitAnswer', ({ code, answer }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room || !room.game || room.game.type !== 'quiz') return;
    const state = room.game;
    if (state.state !== 'question') return;
    state.answers[socket.id] = { answer };
    const totalPlayers = Object.keys(room.players).length;
    if (Object.keys(state.answers).length >= totalPlayers) {
      revealQuiz(room, code.toUpperCase());
    }
  });

  socket.on('quizNext', ({ code }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room || room.hostId !== socket.id) return;
    if (room.game && room.game.type === 'quiz') {
      nextQuizQuestion(room, code.toUpperCase());
    }
  });

  socket.on('drawStroke', ({ code, stroke }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room || !room.game || room.game.type !== 'draw') return;
    const state = room.game;
    if (socket.id !== state.artistId || state.state !== 'drawing') return;
    const payload = { ...stroke, socketId: socket.id };
    state.strokes.push(payload);
    io.to(code.toUpperCase()).emit('drawingStroke', payload);
  });

  socket.on('clearCanvas', ({ code }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room || !room.game || room.game.type !== 'draw') return;
    const state = room.game;
    if (socket.id !== state.artistId) return;
    state.strokes = [];
    io.to(code.toUpperCase()).emit('clearCanvas');
  });

  socket.on('undoStroke', ({ code }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room || !room.game || room.game.type !== 'draw') return;
    const state = room.game;
    if (socket.id !== state.artistId || !state.strokes.length) return;
    state.strokes.pop();
    io.to(code.toUpperCase()).emit('undoStroke', { strokes: state.strokes });
  });

  socket.on('setCanvasBg', ({ code, color }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room || !room.game || room.game.type !== 'draw') return;
    const state = room.game;
    if (socket.id !== state.artistId) return;
    state.bgColor = color || '#ffffff';
    io.to(code.toUpperCase()).emit('canvasBgChange', { color: state.bgColor });
  });

  socket.on('sendGuess', ({ code, guess }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room || !room.game || room.game.type !== 'draw') return;
    const state = room.game;
    if (state.guessed || state.state !== 'drawing') return;
    const cleanGuess = normalize(guess);
    if (!cleanGuess) return;

    const correct = normalize(state.currentPrompt) === cleanGuess;
  const displayGuess = correct ? '*** (correct)' : guess;
  io.to(code.toUpperCase()).emit('guessEcho', { player: room.players[socket.id]?.name || 'Player', guess: displayGuess, correct });

    if (correct) {
      state.guessed = true;
      clearTimer(room);
    const timeLeft = Math.max(0, (state.deadline || Date.now()) - Date.now());
    const bonus = Math.ceil(timeLeft / 8000);
    const artist = room.players[state.artistId];
    if (artist) artist.score += 10 + bonus * 2;
      const guesser = room.players[socket.id];
    if (guesser) guesser.score += 12 + bonus * 2;
    io.to(code.toUpperCase()).emit('guessResult', { prompt: state.currentPrompt, success: true, player: guesser?.name, scores: Object.values(room.players) });
    io.to(code.toUpperCase()).emit('scoreUpdate', { scores: Object.values(room.players) });
      setTimeout(() => startNextDraw(room, code.toUpperCase()), 3200);
    }
  });

  socket.on('skipDraw', ({ code }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room || room.hostId !== socket.id) return;
    if (room.game && room.game.type === 'draw') {
      startNextDraw(room, code.toUpperCase());
    }
  });

  socket.on('submitVote', ({ code, optionIndex }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room || !room.game || room.game.type !== 'poll') return;
    const state = room.game;
    if (state.state !== 'polling') return;
    state.votes[socket.id] = optionIndex;
    const playerCount = Object.keys(room.players).length;
    if (Object.keys(state.votes).length >= playerCount) {
      revealPoll(room, code.toUpperCase());
    }
  });

  socket.on('nextPoll', ({ code }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room || room.hostId !== socket.id) return;
    if (room.game && room.game.type === 'poll') {
      revealPoll(room, code.toUpperCase());
    }
  });

  socket.on('disconnect', () => {
    handleDisconnect(socket);
  });
});

httpServer.listen(PORT, () => {
  console.log(`NYE Party games live on http://localhost:${PORT}`);
});

