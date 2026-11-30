const { db } = require('../db/knex');

const get = (userId) => db('notification_preferences').where({ user_id: userId }).first('in_app', 'email', 'quiet_start', 'quiet_end', 'timezone');

const upsert = (userId, p) =>
  db('notification_preferences')
    .insert({
      user_id: userId,
      in_app: p.in_app ? 1 : 0,
      email: p.email ? 1 : 0,
      quiet_start: p.quiet_start,
      quiet_end: p.quiet_end,
      timezone: p.timezone,
    })
    .onConflict('user_id')
    .merge();

module.exports = { get, upsert };
