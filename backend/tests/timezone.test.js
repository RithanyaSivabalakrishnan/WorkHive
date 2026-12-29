const db = require('../db');

afterAll(() => db.end());

// Hosting servers usually run on UTC. "Today" and "now" must still mean Indian time.
test('every connection uses Indian time, whatever the server uses', async () => {
  const zones = await Promise.all(
    Array.from({ length: 5 }, () => db.query('SELECT @@session.time_zone AS zone, SLEEP(0.05)'))
  );
  expect(zones.map(([[row]]) => row.zone)).toEqual(Array(5).fill('+05:30'));
});

test('a time saved by MySQL reads back as the same moment in Node', async () => {
  const [[{ now }]] = await db.query('SELECT NOW() AS now');
  expect(Math.abs(Date.now() - now.getTime())).toBeLessThan(5000);
});
