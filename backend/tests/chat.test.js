const db = require('../db');
const { app, request, tokenFor } = require('./helpers');

// Raj (4) and Priya (5) are both in team 1
const TEAM = 1;
const PRIYA = 5;
let token;

beforeAll(async () => {
  token = await tokenFor('employee');
});
beforeEach(() => db.query('DELETE FROM team_messages'));
afterAll(() => db.end());

const loadChat = async () => {
  const res = await request(app).get('/api/employee/chat').set('Authorization', `Bearer ${token}`);
  return res.body.data;
};

// Adds "message 1" ... "message N". All share one timestamp, like a fast conversation.
const addMessages = (count) =>
  db.query('INSERT INTO team_messages (team_id, sender_id, message, created_at) VALUES ?', [
    Array.from({ length: count }, (_, i) => [TEAM, PRIYA, `message ${i + 1}`, '2026-12-01 10:00:00']),
  ]);

describe('GET /api/employee/chat', () => {
  test('returns the newest 50 messages, oldest of them first', async () => {
    await addMessages(60);

    const texts = (await loadChat()).map((m) => m.message);

    expect(texts).toEqual(Array.from({ length: 50 }, (_, i) => `message ${i + 11}`));
  });

  test('returns everything when there are fewer than 50', async () => {
    await addMessages(3);

    const texts = (await loadChat()).map((m) => m.message);

    expect(texts).toEqual(['message 1', 'message 2', 'message 3']);
  });

  test('a message just sent appears last, even in a long chat', async () => {
    await addMessages(60);

    await request(app).post('/api/employee/chat')
      .set('Authorization', `Bearer ${token}`).send({ message: 'hello team' });

    expect((await loadChat()).at(-1).message).toBe('hello team');
  });

  test('messages I hid do not use up places in the 50', async () => {
    await addMessages(51);
    const [[newest]] = await db.query('SELECT MAX(message_id) AS id FROM team_messages');
    await db.query('INSERT INTO team_message_deletions (message_id, user_id) VALUES (?, 4)', [newest.id]);

    const texts = (await loadChat()).map((m) => m.message);

    expect(texts).toHaveLength(50);
    expect(texts.at(-1)).toBe('message 50');
  });
});
