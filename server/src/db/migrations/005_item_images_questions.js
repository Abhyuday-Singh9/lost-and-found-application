const { runSqlFile, dropTables } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '005_item_images_questions.sql');
exports.down = (knex) => dropTables(knex, ['verification_questions', 'item_images']);
