// Thin handle on the Socket.IO server. Every function is a safe no-op when no server is attached
// (REST-only processes, unit tests), so services can emit without caring.
let io = null;

const setIo = (instance) => { io = instance; };
const getIo = () => io;

const emitToUser = (userId, event, payload) => { if (io) io.to(`user:${userId}`).emit(event, payload); };
const emitToClaim = (claimId, event, payload) => { if (io) io.to(`claim:${claimId}`).emit(event, payload); };

const isOnline = (userId) => Boolean(io) && (io.sockets.adapter.rooms.get(`user:${userId}`)?.size || 0) > 0;

// True when one of the user's live sockets is currently inside the claim's chat room (they are looking at it).
function isViewingClaim(userId, claimId) {
  if (!io) return false;
  const room = io.sockets.adapter.rooms.get(`claim:${claimId}`);
  if (!room) return false;
  for (const sid of room) {
    const s = io.sockets.sockets.get(sid);
    if (s && s.data.user && s.data.user.id === userId) return true;
  }
  return false;
}

module.exports = { setIo, getIo, emitToUser, emitToClaim, isOnline, isViewingClaim };
