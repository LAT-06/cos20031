const express = require('express');
const router = express.Router();
const analyticsController = require('../controllers/analyticsController');

// GET /api/analytics/predict?arrowCsv=/absolute/path/to/arrows.csv&arrowsPerRound=18
router.get('/predict', analyticsController.predict);
router.post('/predict', analyticsController.predictPost);
router.get('/visualize', analyticsController.visualize);

module.exports = router;
