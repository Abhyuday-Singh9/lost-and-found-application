const router = require('express').Router();

router.use('/health', require('./health'));
router.use('/auth', require('./auth'));
router.use('/categories', require('./categories'));
router.use('/items', require('./items'));
router.use('/claims', require('./claims'));
router.use('/matches', require('./matches'));
router.use('/notifications', require('./notifications'));
router.use('/me', require('./me'));
router.use('/', require('./moderation'));

module.exports = router;
