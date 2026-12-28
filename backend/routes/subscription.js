// backend/routes/subscription.js
// A short summary for every role. Plans and bills are in admin.js.
const express = require('express');
const { getSubscription } = require('../services/billing');
const router = express.Router();

// GET /api/subscription/status
router.get('/status', async (req, res) => {
  try {
    const { plan, expired, subscription_end, days_left } = await getSubscription(req.user.tenant_id);
    res.json({ success: true, data: { plan, expired, end: subscription_end, daysLeft: days_left } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: 'Failed to fetch subscription.' });
  }
});

module.exports = router;
