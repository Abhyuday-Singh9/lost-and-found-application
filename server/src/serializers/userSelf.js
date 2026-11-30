// Returned ONLY to the user themselves (never embed in any other user's response).
module.exports = function userSelf(u) {
  return {
    id: u.id,
    alias: u.alias,
    email: u.email,
    full_name: u.full_name ?? null,
    role: u.role,
    email_verified: Boolean(u.email_verified_at),
    trust_score: u.trust_score,
    status: u.status,
  };
};
