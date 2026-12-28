// A user's own attendance. app.js attaches this one router for all three roles:
//   /api/admin/attendance, /api/manager/attendance, /api/employee/attendance
// The lists of other people's attendance are in admin.js and manager.js.
const express = require('express');
const attendance = require('../services/attendance');
const router = express.Router();

// Sends the data, or a 500 with a readable message
const show = (failure, read) => async (req, res) => {
  try {
    res.json({ success: true, data: await read(req.user) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: failure });
  }
};

// Sends the message, a 400 when a rule says no, or a 500
const act = (message, failure, change) => async (req, res) => {
  try {
    const { error } = await change(req.user);
    if (error) return res.status(400).json({ success: false, error });
    res.json({ success: true, message });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: failure });
  }
};

router.get('/today', show('Failed to fetch attendance.', (user) => attendance.getToday(user.user_id)));
router.get('/history', show('Failed to fetch attendance history.', (user) => attendance.getHistory(user.user_id)));

router.post('/check-in', act('Checked in successfully.', 'Failed to check in.',
  (user) => attendance.checkIn(user)));
router.put('/check-out', act('Checked out successfully.', 'Failed to check out.',
  (user) => attendance.checkOut(user.user_id)));
router.delete('/today', act('Check-in undone.', 'Failed to undo check-in.',
  (user) => attendance.undoCheckIn(user.user_id)));
router.put('/undo-check-out', act('Checkout undone.', 'Failed to undo check-out.',
  (user) => attendance.undoCheckOut(user.user_id)));

module.exports = router;
