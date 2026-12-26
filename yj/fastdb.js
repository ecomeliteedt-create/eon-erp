/* One round trip for reads that start together. D1 is a network call per query: the reads a request issues at the same
   moment (Promise.all) are collected and sent as one db.batch. Writes and INSERT ... RETURNING go straight to the database,
   after any reads already waiting, so the order is kept. Same answers as D1's all() / first(). */
const READ = /^\s*(select|with)\b/i;
export function fastDb(db) {
  let waiting = [], timer = false;
  const one = async q => { try { q.res(q.first ? await q.stmt.first() : await q.stmt.all()); } catch (e) { q.rej(e); } };
  const flush = () => {
    timer = false; const list = waiting; waiting = [];
    if (list.length < 2) { list.forEach(one); return; }
    db.batch(list.map(q => q.stmt)).then(out => list.forEach((q, i) => q.res(q.first ? (out[i].results || [])[0] || null : out[i])),
      () => list.forEach(one)); // one bad query fails the whole batch: run them singly, so each gets its own answer or error
  };
  const queue = (stmt, first) => new Promise((res, rej) => { waiting.push({ stmt, first, res, rej }); if (!timer) { timer = true; setTimeout(flush, 0); } });
  const wrap = (stmt, read) => ({
    raw: stmt,
    bind: (...a) => wrap(stmt.bind(...a), read),
    all: () => (read ? queue(stmt, false) : (flush(), stmt.all())),
    first: col => (read && col === undefined ? queue(stmt, true) : (flush(), stmt.first(col))),
    run: () => (flush(), stmt.run())
  });
  return { prepare: sql => wrap(db.prepare(sql), READ.test(sql) && !/\breturning\b/i.test(sql)), batch: list => (flush(), db.batch(list.map(s => s.raw || s))) };
}
