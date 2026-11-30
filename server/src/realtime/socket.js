// Socket.IO layer (guide 11). Authenticated at the handshake with the access JWT; rooms:
//   user:{userId}  - notifications, claim:updated      (joined automatically)
//   claim:{claimId} - chat events                       (joined ONLY after the server proves the user is a party)
// Persistence always happens before anything is emitted. No ids/emails are ever put in a payload: roles and aliases only.
const { Server } = require('socket.io');
const { z, ZodError } = require('zod');
const { env } = require('../config/env');
const C = require('../config/constants');
const { authenticateToken } = require('../middleware/auth');
const usersRepo = require('../repositories/usersRepository');
const chat = require('../services/chatService');
const { AppError, forbidden } = require('../utils/errors');
const { SlidingWindow } = require('../utils/slidingWindow');
const logger = require('../utils/logger');
const hub = require('./hub');
const { registerSubscribers } = require('./subscribers');

const uuid = z.string().uuid();
const schemas = {
  join: z.object({ claim_id: uuid }).strict(),
  send: z.object({ claim_id: uuid, body: z.string().max(C.CHAT_MAX_BODY_CHARS * 2), client_id: z.string().max(64).optional() }).strict(),
  read: z.object({ claim_id: uuid, up_to_id: z.number().int().positive().optional() }).strict(),
  typing: z.object({ claim_id: uuid }).strict(),
};

function toError(err) {
  if (err instanceof ZodError) return { code: 'VALIDATION_ERROR', message: 'Invalid request.' };
  if (err instanceof AppError) return { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) };
  logger.error({ err: err && err.message }, 'socket handler failed');
  return { code: 'INTERNAL_SERVER_ERROR', message: 'Something went wrong.' };
}

function attachRealtime(httpServer, { origins = env.CORS_ORIGIN_LIST } = {}) {
  registerSubscribers();
  const io = new Server(httpServer, {
    serveClient: false,
    maxHttpBufferSize: C.SOCKET_MAX_BUFFER_BYTES,
    cors: { origin: origins, credentials: true },
  });
  hub.setIo(io);
  const typingWindow = new SlidingWindow({ limit: C.CHAT_TYPING_PER_10S, windowMs: 10 * 1000 });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      if (typeof token !== 'string' || !token) throw new AppError(401, 'UNAUTHORIZED', 'Missing authentication token.');
      const { user, exp } = await authenticateToken(token);
      socket.data.user = user;
      socket.data.exp = exp;
      next();
    } catch (err) {
      next(Object.assign(new Error(err.code || 'UNAUTHORIZED'), { data: { code: err.code || 'UNAUTHORIZED' } }));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    socket.join(`user:${user.id}`);

    // The access token is short-lived: when it runs out the server drops the socket and the client reconnects
    // with a fresh one. A stolen/old token therefore cannot keep a connection open indefinitely.
    const timer = setTimeout(() => { socket.emit('auth:expired'); socket.disconnect(true); }, Math.max(0, socket.data.exp * 1000 - Date.now()));
    timer.unref();
    socket.on('disconnect', () => clearTimeout(timer));

    // Bans and suspensions take effect on the very next action, not at token expiry.
    const stillActive = async () => {
      const fresh = await usersRepo.findAuthById(user.id);
      if (!fresh || fresh.status !== 'active') throw forbidden('This account is suspended or banned.', 'ACCOUNT_RESTRICTED');
    };

    const on = (event, schema, handler, { checkActive = true } = {}) =>
      socket.on(event, async (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          const input = schema.parse(payload ?? {});
          if (checkActive) await stillActive();
          reply({ ok: true, ...(await handler(input)) });
        } catch (err) {
          reply({ ok: false, error: toError(err) }); // tell the client first: an ack sent after disconnect is lost
          if (err instanceof AppError && err.code === 'ACCOUNT_RESTRICTED') socket.disconnect(true);
        }
      });

    on('claim:join', schemas.join, async ({ claim_id }) => {
      const info = await chat.assertCanJoin(claim_id, user); // throws NOT_FOUND for strangers: they never join
      await socket.join(`claim:${claim_id}`);
      return info;
    });

    on('claim:leave', schemas.join, async ({ claim_id }) => {
      await socket.leave(`claim:${claim_id}`);
      return {};
    }, { checkActive: false });

    on('message:send', schemas.send, async ({ claim_id, body, client_id }) => {
      const result = await chat.sendMessage(claim_id, user, { body });
      return { ...result, client_id: client_id || null };
    });

    on('message:read', schemas.read, async ({ claim_id, up_to_id }) => chat.markRead(claim_id, user, up_to_id));

    on('typing', schemas.typing, async ({ claim_id }) => {
      if (!socket.rooms.has(`claim:${claim_id}`)) return {}; // only joined parties can be heard
      if (!typingWindow.hit(socket.id).ok) return {};
      const info = await chat.assertCanJoin(claim_id, user);
      socket.to(`claim:${claim_id}`).emit('typing', { claim_id, role: info.role });
      return {};
    });
  });

  return io;
}

module.exports = { attachRealtime };
