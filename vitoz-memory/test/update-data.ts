// Old days for the update rehearsal. "fill" writes them the way the first version did, "read" lists them again.
import { DatabaseSync } from 'node:sqlite';

const [what, path] = process.argv.slice(2);
const db = new DatabaseSync(path, { readOnly: what === 'read' });
db.exec('PRAGMA busy_timeout=10000');
const [DAY, HOUR] = [86_400_000, 3_600_000];
const today = new Date().setHours(0, 0, 0, 0);
if (what === 'fill') {
  const span = db.prepare('INSERT INTO spans(start,end,state,detail) VALUES(?,?,?,?)');
  const block = db.prepare('INSERT INTO blocks(hour,start,end,kind,app,site,project,title) VALUES(?,?,?,?,?,?,?,?)');
  const talk = db.prepare('INSERT INTO talk(hour,start,end,source) VALUES(?,?,?,?)');
  for (let back = 5; back >= 2; back--) for (let h = 10; h < 20; h++) {
    const t = today - back * DAY + h * HOUR;
    span.run(t, t + HOUR, 'recording', null);
    block.run(t, t, t + HOUR / 2, 'active', 'VS Code', null, 'Orchard', `day ${back}`);
    block.run(t, t + HOUR / 2, t + HOUR, 'active', 'Chrome', 'news.example', null, null);
    talk.run(t, t, t + 9000, 'mic');
  }
}
const old = (sql: string) => db.prepare(sql).all(today - DAY);
console.log(JSON.stringify([old('SELECT start,end,state,detail FROM spans WHERE end<? ORDER BY start'), old('SELECT start,end,kind,app,site,project,title FROM blocks WHERE end<? ORDER BY start'), old('SELECT start,end,source FROM talk WHERE end<? ORDER BY start')]));
db.close();
