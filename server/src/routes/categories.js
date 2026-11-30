const router = require('express').Router();
const handler = require('../utils/asyncHandler');
const c = require('../controllers/itemsController');

router.get('/', handler(c.listCategories));

module.exports = router;
