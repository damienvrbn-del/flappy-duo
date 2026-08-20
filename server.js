const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

// État des salles (rooms)
const rooms = {};

function createRoomState() {
  return {
    players: {}, // socketId -> { y, velocity, ready, color }
    pipes: [],
    gameStarted: false,
    gameOver: false,
    score: 0,
    pipeTimer: 0,
    frame: 0,
  };
}

const COLORS = ['#FFD93D', '#6BCB77'];

io.on('connection', (socket) => {
  let currentRoom = null;

  socket.on('joinRoom', (roomId) => {
    if (!rooms[roomId]) {
      rooms[roomId] = createRoomState();
    }
    const room = rooms[roomId];
    const playerCount = Object.keys(room.players).length;

    if (playerCount >= 2) {
      socket.emit('roomFull');
      return;
    }

    currentRoom = roomId;
    socket.join(roomId);

    room.players[socket.id] = {
      y: 250,
      velocity: 0,
      color: COLORS[playerCount],
      alive: true,
    };

    socket.emit('init', {
      playerId: socket.id,
      color: room.players[socket.id].color,
      playerCount: playerCount + 1,
    });

    io.to(roomId).emit('playersUpdate', {
      count: Object.keys(room.players).length,
      players: room.players,
    });

    // Démarre la partie quand 2 joueurs sont là
    if (Object.keys(room.players).length === 2) {
      room.gameStarted = true;
      room.gameOver = false;
      room.pipes = [];
      room.score = 0;
      room.frame = 0;
      io.to(roomId).emit('startGame');
      startGameLoop(roomId);
    }
  });

  socket.on('flap', () => {
    const room = rooms[currentRoom];
    if (!room || !room.players[socket.id] || room.gameOver) return;
    room.players[socket.id].velocity = -7.5;
  });

  socket.on('restart', () => {
    const room = rooms[currentRoom];
    if (!room) return;
    room.gameOver = false;
    room.gameStarted = true;
    room.pipes = [];
    room.score = 0;
    room.frame = 0;
    Object.keys(room.players).forEach((id) => {
      room.players[id].y = 250;
      room.players[id].velocity = 0;
      room.players[id].alive = true;
    });
    io.to(currentRoom).emit('startGame');
    startGameLoop(currentRoom);
  });

  socket.on('disconnect', () => {
    if (currentRoom && rooms[currentRoom]) {
      delete rooms[currentRoom].players[socket.id];
      rooms[currentRoom].gameStarted = false;
      rooms[currentRoom].gameOver = true;
      io.to(currentRoom).emit('opponentLeft');

      if (Object.keys(rooms[currentRoom].players).length === 0) {
        delete rooms[currentRoom];
      }
    }
  });
});

const GRAVITY = 0.45;
const PIPE_GAP = 170;
const PIPE_WIDTH = 70;
const PIPE_SPEED = 3.2;
const GAME_WIDTH = 480;
const GAME_HEIGHT = 640;
const BIRD_SIZE = 28;

function startGameLoop(roomId) {
  const room = rooms[roomId];
  if (room.loopInterval) clearInterval(room.loopInterval);

  room.loopInterval = setInterval(() => {
    if (!room.gameStarted || room.gameOver) {
      clearInterval(room.loopInterval);
      return;
    }

    room.frame++;

    // Physique des deux joueurs
    Object.values(room.players).forEach((p) => {
      if (!p.alive) return;
      p.velocity += GRAVITY;
      p.y += p.velocity;
    });

    // Génération des tuyaux
    if (room.frame % 90 === 0) {
      const topHeight = 80 + Math.random() * (GAME_HEIGHT - PIPE_GAP - 240);
      room.pipes.push({
        x: GAME_WIDTH,
        topHeight,
        bottomY: topHeight + PIPE_GAP,
        passed: false,
      });
    }

    // Déplacement des tuyaux
    room.pipes.forEach((pipe) => {
      pipe.x -= PIPE_SPEED;
    });
    room.pipes = room.pipes.filter((pipe) => pipe.x > -PIPE_WIDTH);

    // Score
    room.pipes.forEach((pipe) => {
      if (!pipe.passed && pipe.x + PIPE_WIDTH < 80) {
        pipe.passed = true;
        room.score++;
      }
    });

    // Collisions — SI UN JOUEUR MEURT, TOUT LE MONDE MEURT
    let someoneDead = false;
    Object.values(room.players).forEach((p) => {
      if (p.y < 0 || p.y + BIRD_SIZE > GAME_HEIGHT) {
        someoneDead = true;
      }
      room.pipes.forEach((pipe) => {
        const birdLeft = 80;
        const birdRight = 80 + BIRD_SIZE;
        const inPipeX = birdRight > pipe.x && birdLeft < pipe.x + PIPE_WIDTH;
        if (inPipeX) {
          if (p.y < pipe.topHeight || p.y + BIRD_SIZE > pipe.bottomY) {
            someoneDead = true;
          }
        }
      });
    });

    if (someoneDead) {
      room.gameOver = true;
      room.gameStarted = false;
      io.to(roomId).emit('gameOver', { score: room.score });
      clearInterval(room.loopInterval);
      return;
    }

    io.to(roomId).emit('gameState', {
      players: room.players,
      pipes: room.pipes,
      score: room.score,
    });
  }, 1000 / 60);
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Serveur lancé sur port ${PORT}`));