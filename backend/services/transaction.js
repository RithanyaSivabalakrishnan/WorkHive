// Runs several queries as one unit: all of them are saved, or none.
//
// Every query inside must use the `conn` it is given, never the shared pool:
//  - MySQL variables such as @pid live in one connection. Through the pool, each query
//    may get a different connection and read a value that belongs to another request.
//  - A lock taken by one connection does not protect queries sent through another.
const db = require('../db');

async function withTransaction(work) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release(); // always give it back, or the pool runs out of connections
  }
}

module.exports = { withTransaction };
