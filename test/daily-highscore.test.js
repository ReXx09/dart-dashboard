const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { selectDailyHighscore } = require('../public/daily-highscore-display');

const sqliteFile = path.join(os.tmpdir(), `dart-dashboard-daily-${process.pid}-${Date.now()}.db`);
process.env.DB_CLIENT = 'sqlite';
process.env.DB_SQLITE_FILE = sqliteFile;
const { app, dataStore, createFireTvServer } = require('../server');

test('Tagesanzeige rotiert Gleichstände in beiden Kategorien unabhängig', () => {
  const data = {
    bestPlayers: [{ player: 'Anna' }, { player: 'Ben' }, { player: 'Clara' }],
    bestCheckoutPlayers: [{ player: 'David' }, { player: 'Eva' }]
  };
  const alternate = { mode: 'alternate', intervalMs: 5000 };
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(tick => {
    const result = selectDailyHighscore(data, alternate, tick * 5000);
    return [result.showCheckout, result.best.player];
  }), [
    [true, 'David'], [false, 'Anna'], [true, 'Eva'],
    [false, 'Ben'], [true, 'David'], [false, 'Clara']
  ]);
  assert.equal(selectDailyHighscore(data, { mode: 'daily-highscore', intervalMs: 5000 }, 5000).best.player, 'Ben');
  assert.equal(selectDailyHighscore(data, { mode: 'checkout', intervalMs: 5000 }, 5000).best.player, 'Eva');
  assert.equal(selectDailyHighscore({ best: { player: 'Alt' } }, { mode: 'daily-highscore', intervalMs: 5000 }, 0).best.player, 'Alt');
  assert.equal(selectDailyHighscore(null, alternate, 0).best, null);
});

test('Tageshighscores zeigen alle verschiedenen Erstplatzierten, auch jenseits des Listenlimits', async () => {
  await dataStore.init({});
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const tvServer = await new Promise(resolve => {
    const instance = createFireTvServer().listen(0, '127.0.0.1', () => resolve(instance));
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const tvBase = 'http://127.0.0.1:' + tvServer.address().port;
  const getDaily = async () => {
    const response = await fetch(base + '/api/highscores/daily');
    assert.equal(response.status, 200);
    return response.json();
  };

  try {
    const empty = await getDaily();
    assert.deepEqual(empty.bestPlayers, []);
    assert.deepEqual(empty.bestCheckoutPlayers, []);

    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const ts = midnight.getTime();
    const entries = [
      { player: 'Gestern', profileId: 4, score: 180, kind: '180er', ts: ts - 1 },
      { player: 'Anna', profileId: 1, score: 160, kind: '140+', ts: ts + 1 },
      { player: 'Anna', profileId: 1, score: 160, kind: '140+', ts: ts + 2 },
      { player: 'Anna früher', profileId: 1, score: 160, kind: '140+', ts: ts + 2 },
      { player: 'Ben', profileId: 2, score: 160, kind: '140+', ts: ts + 3 },
      { player: 'Clara', score: 160, kind: '140+', ts: ts + 4 },
      { player: 'Elimination', score: 999, kind: 'elimination', legWin: true, ts: ts + 4 },
      { player: 'Anna', profileId: 1, score: 100, kind: 'checkout', ts: ts + 5 },
      { player: 'Ben', profileId: 2, score: 100, kind: 'checkout', ts: ts + 6 },
      { player: 'Ben', profileId: 2, score: 100, kind: 'checkout', ts: ts + 7 },
      { player: 'Clara', score: 80, kind: 'checkout', ts: ts + 8 }
    ];
    for (const entry of entries) await dataStore.addHighscore(entry);
    await dataStore.sqlite.run(`WITH RECURSIVE n(i) AS (
      SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5001
    ) INSERT INTO highscores (player, profile_id, score, kind, leg_win, ts)
      SELECT 'Ben', 2, 160, '140+', 0, ? + i FROM n`, [ts + 100]);

    const daily = await getDaily();
    assert.equal(daily.list.length, 5000);
    assert.deepEqual(daily.bestPlayers.map(entry => entry.player), ['Anna', 'Ben', 'Clara']);
    assert.deepEqual(daily.bestCheckoutPlayers.map(entry => entry.player), ['Anna', 'Ben']);
    assert.equal(daily.best.player, 'Anna');
    assert.equal(daily.bestCheckout.player, 'Anna');
    const summaryResponse = await fetch(base + '/api/highscores/daily?summary=1');
    assert.equal(summaryResponse.status, 200);
    const summary = await summaryResponse.json();
    assert.deepEqual(summary.bestPlayers, daily.bestPlayers);
    assert.deepEqual(summary.bestCheckoutPlayers, daily.bestCheckoutPlayers);
    assert.equal('list' in summary, false);

    await dataStore.addHighscore({ player: 'Clara', score: 180, kind: '180er', ts: ts + 10000 });
    const improved = await getDaily();
    assert.deepEqual(improved.bestPlayers.map(entry => entry.player), ['Clara']);
    assert.deepEqual(improved.bestCheckoutPlayers.map(entry => entry.player), ['Anna', 'Ben']);

    const script = await fetch(tvBase + '/daily-highscore-display.js?v=1');
    assert.equal(script.status, 200);
    assert.match(await script.text(), /selectDailyHighscore/);
  } finally {
    server.closeAllConnections();
    tvServer.closeAllConnections();
    await Promise.all([
      new Promise(resolve => server.close(resolve)),
      new Promise(resolve => tvServer.close(resolve))
    ]);
    if (dataStore.sqlite) await dataStore.sqlite.close();
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(sqliteFile + suffix, { force: true });
  }
});
