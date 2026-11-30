const { db } = require('../db/knex');

const list = () => db('categories').orderBy('id').select('id', 'name', 'icon', 'is_sensitive');
const findById = (id) => db('categories').where({ id }).first('id', 'name', 'icon', 'is_sensitive');

module.exports = { list, findById };
