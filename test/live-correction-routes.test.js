const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sqliteFile = path.join(os.tmpdir(), `dart-dashboard-routes-${process.pid}-${Date.now()}.db`);
process.env.DB_CLIENT = 'sqlite';
process.env.DB_SQLITE_FILE = sqliteFile;
process.env.PLAYER_SWITCH_DELAY_MS = '300';
process.env.SINGLE_PLAYER_SWITCH_DELAY_MS = '300';

const { app, dataStore, applyArduinoThrowFromMatrix } = require('../server');

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function withApp(run) {
  const randomBackup = Math.random;
  Math.random = () => 0;
  await dataStore.init({});
  await dataStore.savePlayers([
    { slot: 1, name: 'Alice', active: true },
    { slot: 2, name: 'Bob', active: true },
    { slot: 3, name: 'Carol', active: true }
  ]);
  const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, url, body) => {
    const response = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };

  try {
    await run(call);
    await wait(400);
  } finally {
    Math.random = randomBackup;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (dataStore.sqlite) await dataStore.sqlite.close();
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(sqliteFile + suffix, { force: true });
  }
}

const flow = state => ({
  activePlayer: state.game.activePlayer,
  currentThrow: state.game.currentThrow,
  turnId: state.game.turnId,
  throwRound: state.game.throwRound,
  status: state.game.status
});

async function startCricketRound25(call, { tied = false } = {}) {
  const start = await call('POST', '/api/duels/start', {
    matchType: 'group', mode: 'cricket', playerSlots: [1, 2], keepOrder: true
  });
  assert.equal(start.status, 200);
  const next = async () => {
    const result = await call('POST', '/api/live/next-player');
    assert.equal(result.status, 200);
    return result.body;
  };
  const hit = async (slot, number, multiplier) => {
    const result = await call('POST', '/api/live/throw', { playerSlot: slot, number, multiplier, points: number * multiplier });
    assert.equal(result.status, 200);
    return result.body;
  };
  await hit(1, 20, 3);
  if (!tied) await hit(1, 20, 1);
  for (let turn = 0; turn < 48; turn++) await next();
  const state = await next();
  assert.equal(state.game.throwRound, 25);
  assert.equal(state.game.status, 'running');
  assert.equal(state.players[state.game.activePlayer].slot, 2);
  return { next, hit };
}

test('Cricket: Nach Runde 25 gewinnt der Führende auch bei vorzeitigem Spielerwechsel', async () => {
  await withApp(async call => {
    const { next } = await startCricketRound25(call);
    const state = await next();
    assert.equal(state.game.status, 'leg-finished');
    assert.equal(state.game.throwRound, 25);
    assert.equal(state.lastAction.winnerSlot, 1);
    assert.equal(state.players[0].legs, 1);
    assert.equal((await call('POST', '/api/live/next-player')).status, 400);
  });
});

test('Cricket: Der letzte Matrixwurf der 25. Runde kann die Führung wechseln', async () => {
  await withApp(async call => {
    const { hit } = await startCricketRound25(call);
    await hit(2, 19, 3);
    await hit(2, 19, 1);
    const result = await applyArduinoThrowFromMatrix({ code: 119 });
    assert.equal(result.ok, true);
    const state = (await call('GET', '/api/live/state')).body;
    assert.equal(state.game.status, 'leg-finished');
    assert.equal(state.game.throwRound, 25);
    assert.equal(state.lastAction.winnerSlot, 2);
    assert.equal(state.players[1].cricketPoints, 38);
  });
});

test('Cricket: Ein Fehlwurf als letzter Dart entscheidet nach Punkten für den anderen Spieler', async () => {
  await withApp(async call => {
    const { hit } = await startCricketRound25(call);
    await hit(2, 19, 3);
    await hit(2, 19, 1);
    const result = await call('POST', '/api/live/throw', { playerSlot: 2, points: 0 });
    assert.equal(result.status, 200);
    assert.equal(result.body.game.status, 'leg-finished');
    assert.equal(result.body.lastAction.winnerSlot, 1);
    assert.equal(result.body.players[1].cricketPoints, 19);
  });
});

test('Cricket: Bei Gleichstand bekommen beide Spieler eine volle Zusatzrunde', async () => {
  await withApp(async call => {
    const { next, hit } = await startCricketRound25(call, { tied: true });
    const tied = await next();
    assert.equal(tied.game.throwRound, 26);
    assert.equal(tied.game.status, 'running');
    await hit(1, 19, 3);
    await hit(1, 19, 1);
    assert.equal((await next()).game.status, 'running');
    const finished = await next();
    assert.equal(finished.lastAction.winnerSlot, 1);
    assert.equal(finished.game.status, 'leg-finished');
  });
});

test('Cricket wertet Matrix-Treffer bei drei Spielern bis alle geschlossen haben', async () => {
  await withApp(async call => {
    const started = await call('POST', '/api/duels/start', {
      matchType: 'group', mode: 'cricket', playerSlots: [1, 2, 3], keepOrder: true
    });
    assert.equal(started.status, 200);
    const hit = async code => {
      const result = await applyArduinoThrowFromMatrix({ code });
      assert.equal(result.ok, true, JSON.stringify(result));
      await wait(5);
    };
    const next = async () => assert.equal((await call('POST', '/api/live/next-player')).status, 200);
    await hit(320);
    await next();
    await hit(320);
    await next();
    await hit(119);
    await next();
    await hit(320);
    let state = (await call('GET', '/api/live/state')).body;
    assert.equal(state.players[0].cricketPoints, 60);
    assert.equal(state.lastAction.cricketPointsAwarded, 60);
    const corrected = await call('POST', '/api/live/correct-last', { cricketNumber: 20, cricketMultiplier: 2 });
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
    assert.equal(corrected.body.players[0].cricketPoints, 40);
    await next();
    await next();
    await hit(320);
    await next();
    await hit(120);
    state = (await call('GET', '/api/live/state')).body;
    assert.equal(state.players[0].cricketPoints, 40);
    assert.equal(state.lastAction.cricketPointsAwarded, 0);
  });
});

test('Cricket-Schnellwürfe werten und rekonstruieren die richtigen Segmente', async () => {
  await withApp(async call => {
    const started = await call('POST', '/api/duels/start', {
      matchType: 'direct', mode: 'cricket', playerSlots: [1, 2], keepOrder: true
    });
    assert.equal(started.status, 200);
    for (const points of [60, 20, 20]) {
      const thrown = await call('POST', '/api/live/throw', { playerIndex: 0, points });
      assert.equal(thrown.status, 200);
    }
    let state = (await call('GET', '/api/live/state')).body;
    assert.equal(state.players[0].cricketPoints, 40);
    assert.deepEqual(state.players[0].throws.map(dart => dart.segment), ['T20', 'S20', 'S20']);
    const corrected = await call('POST', '/api/live/correct-last', { cricketNumber: 20, cricketMultiplier: 2 });
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
    state = corrected.body;
    assert.equal(state.players[0].cricketPoints, 60);
    assert.equal(state.players[0].throws[2].segment, 'D20');
  });
});

test('Wurfkorrektur über die Routen lässt Spielerwechsel, Countdown und Leg unberührt', async () => {
  await withApp(async call => {
    const throwDart = (playerIndex, points) => call('POST', '/api/live/throw', { playerIndex, points });

    // 1) Korrektur während des Wechsel-Countdowns: Countdown läuft weiter, Korrektur geht nicht verloren.
    const started = await call('POST', '/api/live/start', { mode: '501', checkoutRule: 'double', playerSlots: [1, 2] });
    assert.equal(started.status, 200);
    assert.ok(started.body.game.startedAt > 0);
    await throwDart(0, 20);
    await throwDart(0, 20);
    const third = await throwDart(0, 20);
    assert.equal(third.body.lastAction.autoAdvancePending, true);

    const corrected = await call('POST', '/api/live/correct-last', { delta: 40 });
    assert.equal(corrected.status, 200);
    assert.deepEqual(flow(corrected.body), { activePlayer: 0, currentThrow: 3, turnId: 1, throwRound: 1, status: 'running' });
    assert.equal(corrected.body.lastAction.autoAdvancePending, true);
    assert.equal(corrected.body.players[0].remaining, 401);
    assert.deepEqual(corrected.body.players[0].currentRoundPoints, [20, 20, 60]);
    const correctedSegments = await dataStore.sqlite.all('SELECT segment FROM player_throw_segments WHERE player_slot = 1 ORDER BY thrown_at');
    assert.deepEqual(correctedSegments.map(row => row.segment), ['D10', 'D10', 'T20']);

    await wait(900);
    const afterCountdown = (await call('GET', '/api/live/state')).body;
    assert.deepEqual(flow(afterCountdown), { activePlayer: 1, currentThrow: 0, turnId: 2, throwRound: 1, status: 'running' });
    assert.equal(afterCountdown.players[0].remaining, 401);
    const persisted = await dataStore.getLiveState(null);
    assert.equal(persisted.players[0].remaining, 401);
    assert.equal(persisted.game.activePlayer, 1);

    // 2) Versehentlicher Fehlwurf-Klick: Wert nachtragen, ohne dass der Spieler wechselt.
    await dataStore.sqlite.run('DELETE FROM player_throw_segments');
    await call('POST', '/api/live/start', { mode: '501', checkoutRule: 'double', playerSlots: [1, 2] });
    await throwDart(0, 20);
    const missClick = await call('POST', '/api/live/next-player');
    assert.deepEqual(flow(missClick.body), { activePlayer: 1, currentThrow: 0, turnId: 2, throwRound: 1, status: 'running' });

    const missingDart = await call('POST', '/api/live/correct-last', { delta: 60 });
    assert.equal(missingDart.status, 200);
    assert.deepEqual(flow(missingDart.body), { activePlayer: 1, currentThrow: 0, turnId: 2, throwRound: 1, status: 'running' });
    assert.equal(missingDart.body.lastAction.type, 'next-player');
    assert.equal(missingDart.body.players[0].remaining, 421);
    assert.deepEqual(missingDart.body.players[0].currentRoundPoints, [20, 0, 60]);
    await wait(100);
    const segments = await dataStore.sqlite.all('SELECT segment, points FROM player_throw_segments WHERE player_slot = 1 ORDER BY thrown_at');
    assert.deepEqual(segments.map(row => row.segment), ['D10', 'T20']);

    // 3) Wurf entfernen setzt Schritt für Schritt auf den Stand vor dem Wurf zurück.
    const undoCorrected = await call('POST', '/api/live/undo');
    assert.equal(undoCorrected.status, 200);
    assert.deepEqual(flow(undoCorrected.body), { activePlayer: 0, currentThrow: 2, turnId: 1, throwRound: 1, status: 'running' });
    assert.equal(undoCorrected.body.players[0].remaining, 481);
    assert.equal(undoCorrected.body.lastAction.autoAdvancePending, undefined);

    const undoMiss = await call('POST', '/api/live/undo');
    assert.deepEqual(flow(undoMiss.body), { activePlayer: 0, currentThrow: 1, turnId: 1, throwRound: 1, status: 'running' });
    assert.equal(undoMiss.body.players[0].throws.length, 1);
    assert.equal(undoMiss.body.players[0].turns, 1);
    assert.equal((await dataStore.getLiveState(null)).game.currentThrow, 1);
    await wait(100);
    assert.deepEqual((await dataStore.sqlite.all('SELECT segment FROM player_throw_segments WHERE player_slot = 1')).map(row => row.segment), ['D10']);

    // 4) Ungültige Korrekturen ändern nichts und liefern eine Fehlermeldung.
    const tooHigh = await call('POST', '/api/live/correct-last', { delta: 170 });
    assert.equal(tooHigh.status, 400);
    assert.equal((await call('GET', '/api/live/state')).body.players[0].remaining, 481);
  });
});

test('Checkout per Korrektur beendet das Leg regelkonform, danach sind Korrekturen gesperrt', async () => {
  await withApp(async call => {
    const throwDart = (playerIndex, points) => call('POST', '/api/live/throw', { playerIndex, points });

    await call('POST', '/api/live/start', { mode: '301', checkoutRule: 'double', playerSlots: [1, 2] });
    await throwDart(0, 180);
    await call('POST', '/api/live/next-player');
    await call('POST', '/api/live/next-player');
    await throwDart(0, 81);
    await call('POST', '/api/live/next-player');

    const overshoot = await call('POST', '/api/live/correct-last', { delta: 60 });
    assert.equal(overshoot.status, 400);
    assert.match(overshoot.body.error, /überworfen/);

    const checkout = await call('POST', '/api/live/correct-last', { delta: 40 });
    assert.equal(checkout.status, 200);
    assert.equal(checkout.body.game.status, 'leg-finished');
    assert.equal(checkout.body.players[0].remaining, 0);
    assert.equal(checkout.body.players[0].legs, 1);
    assert.equal(checkout.body.lastAction.winnerSlot, 1);
    assert.equal(checkout.body.lastAction.legWin, true);

    assert.equal((await call('POST', '/api/live/correct-last', { delta: 1 })).status, 400);
    assert.equal((await call('POST', '/api/live/undo')).status, 400);
  });
});

test('Elimination: Korrektur und Rücknahme folgen den Regeln, ohne den Spielfluss zu ändern', async () => {
  await withApp(async call => {
    const throwDart = (playerIndex, points) => call('POST', '/api/live/throw', { playerIndex, points });

    await call('POST', '/api/live/start', { mode: 'elimination', checkoutRule: 'double', playerSlots: [1, 2, 3] });
    await throwDart(0, 20);
    await throwDart(0, 20);
    await throwDart(0, 20);
    await call('POST', '/api/live/next-player');
    await throwDart(1, 20);
    await throwDart(1, 20);
    const missClick = await call('POST', '/api/live/next-player');
    assert.deepEqual(flow(missClick.body), { activePlayer: 2, currentThrow: 0, turnId: 3, throwRound: 1, status: 'running' });
    assert.equal(missClick.body.players[1].totalScored, 40);

    const corrected = await call('POST', '/api/live/correct-last', { delta: 20 });
    assert.equal(corrected.status, 200);
    assert.deepEqual(flow(corrected.body), { activePlayer: 2, currentThrow: 0, turnId: 3, throwRound: 1, status: 'running' });
    assert.equal(corrected.body.lastAction.type, 'next-player');
    assert.equal(corrected.body.players[1].totalScored, 60);
    assert.equal(corrected.body.players[0].totalScored, 0);
    assert.equal(corrected.body.players[0].eliminatedCount, 1);
    assert.equal(corrected.body.eliminationEvents.length, 1);

    const undone = await call('POST', '/api/live/undo');
    assert.equal(undone.status, 200);
    assert.deepEqual(flow(undone.body), { activePlayer: 1, currentThrow: 2, turnId: 2, throwRound: 1, status: 'running' });
    assert.equal(undone.body.players[0].totalScored, 60);
    assert.equal(undone.body.players[0].eliminatedCount, 0);
    assert.equal(undone.body.players[1].totalScored, 40);
    assert.equal(undone.body.eliminationEvents.length, 0);
  });
});

test('Undo entfernt auch den bereits gespeicherten Turn-Highscore der korrigierten Aufnahme', async () => {
  await withApp(async call => {
    const started = await call('POST', '/api/duels/start', {
      mode: '501',
      matchType: 'direct',
      checkoutRule: 'double',
      bestOf: 1,
      playerSlots: [1, 2]
    });
    assert.equal(started.status, 200);
    const duelId = started.body.game.duelId;

    const throwDart = points => call('POST', '/api/live/throw', { playerIndex: 0, points });
    await throwDart(60);
    await throwDart(60);
    await throwDart(60);
    await wait(50);

    const beforeUndo = await dataStore.sqlite.all('SELECT id FROM highscores WHERE duel_id = ? AND player_slot = 1', [duelId]);
    assert.equal(beforeUndo.length, 1);

    const undone = await call('POST', '/api/live/undo');
    assert.equal(undone.status, 200);
    const afterUndo = await dataStore.sqlite.all('SELECT id FROM highscores WHERE duel_id = ? AND player_slot = 1', [duelId]);
    assert.equal(afterUndo.length, 0);
  });
});

test('Korrektur des letzten Darts ersetzt den gespeicherten Turn-Highscore (180 -> 160)', async () => {
  await withApp(async call => {
    const started = await call('POST', '/api/duels/start', {
      mode: '501',
      matchType: 'direct',
      checkoutRule: 'double',
      bestOf: 1,
      playerSlots: [1, 2]
    });
    assert.equal(started.status, 200);
    const duelId = started.body.game.duelId;

    const throwDart = points => call('POST', '/api/live/throw', { playerIndex: 0, points });
    await throwDart(60);
    await throwDart(60);
    await throwDart(60);

    const corrected = await call('POST', '/api/live/correct-last', { delta: -20 });
    assert.equal(corrected.status, 200);
    assert.equal(corrected.body.players[0].remaining, 341);
    await wait(100);

    const rows = await dataStore.sqlite.all('SELECT score, kind FROM highscores WHERE duel_id = ? AND player_slot = 1', [duelId]);
    assert.deepEqual(rows.map(row => ({ score: row.score, kind: row.kind })), [{ score: 160, kind: '160er' }]);

    // Erneute Korrektur derselben Aufnahme ersetzt den Eintrag wieder, statt einen zweiten anzulegen.
    const lowered = await call('POST', '/api/live/correct-last', { delta: -40 });
    assert.equal(lowered.status, 200);
    await wait(100);
    const loweredRows = await dataStore.sqlite.all('SELECT score, kind FROM highscores WHERE duel_id = ? AND player_slot = 1', [duelId]);
    assert.deepEqual(loweredRows.map(row => ({ score: row.score, kind: row.kind })), [{ score: 120, kind: '100+' }]);
  });
});

test('Gesamtstatistik folgt dem Profil statt dem Slot und ein Profil darf nicht in zwei Slots stehen', async () => {
  await withApp(async call => {
    const [annaId, benId] = await dataStore.saveProfiles([{ name: 'Anna' }, { name: 'Ben' }]);
    const playDuel = async (slotOfAnna, slotOfBen, winnerSlot) => {
      const players = [{ slot: slotOfAnna, name: 'Anna', profileId: annaId }, { slot: slotOfBen, name: 'Ben', profileId: benId }];
      const duel = await dataStore.createDuel({ mode: '501', matchType: 'direct', players });
      await dataStore.recordDuelLeg({ duelId: duel.id, mode: '501', winnerSlot, startedAt: Date.now() - 1000, players });
      await dataStore.sqlite.run("UPDATE duels SET status = 'finished' WHERE id = ?", [duel.id]);
    };
    await playDuel(1, 2, 1);
    await playDuel(2, 1, 2);
    await playDuel(2, 1, 2);
    // Slot-Statistik, die nach dem Wechsel sonst dem aktuellen Slot-Profil zugeschlagen würde.
    await dataStore.initPlayerStats(1);
    await dataStore.sqlite.run('UPDATE player_stats SET games_played = 50, games_won = 40 WHERE player_id = 1');

    const conflict = await call('PUT', '/api/players', [
      { slot: 1, name: 'Ben', active: true, profileId: benId },
      { slot: 2, name: 'Ben', active: true, profileId: benId }
    ]);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, 'PROFILE_IN_MULTIPLE_SLOTS');
    assert.equal((await call('PUT', '/api/players', [
      { slot: 1, name: 'Ben', active: true, profileId: benId },
      { slot: 2, name: 'Anna', active: true, profileId: annaId }
    ])).status, 200);

    const { body } = await call('GET', '/api/highscores/overview');
    const anna = body.profileStats.find(entry => entry.profileId === annaId);
    const ben = body.profileStats.find(entry => entry.profileId === benId);
    assert.equal(anna.gamesPlayed, 3);
    assert.equal(anna.gamesWon, 3);
    assert.equal(ben.gamesPlayed, 3);
    assert.equal(ben.gamesWon, 0);
    const totals = body.metrics.gamesPlayed.filter(entry => entry.mode === 'gesamt' && entry.category === 'all');
    assert.deepEqual(totals.map(entry => [entry.player, entry.gamesPlayed]).sort(), [['Anna', 3], ['Ben', 3]]);
  });
});

test('Startdialog: Profile und Gäste bekommen freie Slots, Wurfreihenfolge und Anwurf-Wechsel bleiben erhalten', async () => {
  await withApp(async call => {
    const [doraId] = await dataStore.saveProfiles([{ name: 'Dora', color: '#123456' }]);
    const started = await call('POST', '/api/duels/start', {
      matchType: 'group', mode: '501', checkoutRule: 'double', bestOf: 3, keepOrder: true,
      participants: [{ name: 'Gast Max' }, { profileId: doraId }, { slot: 2 }]
    });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.deepEqual(started.body.players.map(player => [player.slot, player.name]), [[4, 'Gast Max'], [5, 'Dora'], [2, 'Bob']]);
    assert.equal(started.body.game.activePlayer, 0);
    assert.equal(started.body.game.startingPlayerSlot, 4);

    const slots = (await call('GET', '/api/players')).body;
    const slotList = Array.isArray(slots) ? slots : slots.players;
    assert.deepEqual(slotList.find(player => player.slot === 5), { slot: 5, name: 'Dora', active: true, color: '#123456', profileId: doraId });
    assert.equal(slotList.find(player => player.slot === 4).active, true);

    const state = (await call('GET', '/api/live/state')).body;
    assert.deepEqual(state.players.map(player => player.slot), [4, 5, 2]);

    const nextLeg = await call('POST', '/api/live/reset', { carryLegs: true });
    assert.deepEqual(nextLeg.body.players.map(player => player.slot), [4, 5, 2]);
    assert.equal(nextLeg.body.game.startingPlayerSlot, 5);
    assert.equal(nextLeg.body.game.activePlayer, 1);

    const tooMany = await call('POST', '/api/duels/start', {
      matchType: 'group', mode: '501', checkoutRule: 'double', bestOf: 1,
      participants: ['A', 'B', 'C', 'D', 'E', 'F'].map(name => ({ name: 'Neu ' + name }))
    });
    assert.equal(tooMany.status, 400);
    assert.match(tooMany.body.error, /Nicht genug freie Slots/);
  });
});

test('Slot-Vergabe überschreibt inaktive Gast-Slots vor inaktiven Profil-Slots', () => {
  const { assignParticipantSlots } = require('../lib/match-participants');
  const players = [
    { slot: 1, name: 'Miche', active: false, profileId: 7 },
    { slot: 2, name: 'Gast Alt', active: false, profileId: null },
    { slot: 3, name: 'Bob', active: true, profileId: null }
  ];
  const result = assignParticipantSlots(players, [{ name: 'Neu' }, { slot: 3 }], []);
  assert.deepEqual(result.slots, [2, 3]);
  assert.equal(result.players.find(player => player.slot === 1).name, 'Miche');
});

test('Profilstatistik, Verlauf und Segmente bleiben getrennt, wenn ein anderes Profil den Slot übernimmt', async () => {
  await withApp(async call => {
    const [annaId, benId] = await dataStore.saveProfiles([{ name: 'Anna' }, { name: 'Ben' }]);
    const season = String(new Date().getFullYear());
    const playLeg = async (slotOneProfile, slotOneName, segment, points, slotOneWins) => {
      const players = [
        { slot: 1, name: slotOneName, profileId: slotOneProfile, turns: 15, totalScored: 501, average: 100.2, bestTurn: points, lastCheckoutValue: 81, checkoutAttempts: 2, checkoutSuccess: slotOneWins ? 1 : 0 },
        { slot: 2, name: 'Gast', profileId: null, turns: 15, totalScored: 300, average: 60, bestTurn: 60 }
      ];
      const duel = await dataStore.createDuel({ mode: '501', matchType: 'direct', players });
      const now = Date.now();
      await dataStore.sqlite.run(
        'INSERT INTO player_throw_segments (player_slot, segment, points, mode, bust, thrown_at, duel_id, season) VALUES (1, ?, ?, ?, 0, ?, ?, ?)',
        [segment, points, '501', now - 500, duel.id, season]
      );
      await dataStore.recordDuelLeg({ duelId: duel.id, mode: '501', winnerSlot: slotOneWins ? 1 : 2, startedAt: now - 1000, players });
      await dataStore.sqlite.run("UPDATE duels SET status = 'finished', winner_slot = ? WHERE id = ?", [slotOneWins ? 1 : 2, duel.id]);
    };
    await playLeg(annaId, 'Anna', 'T20', 60, true);
    // Ben übernimmt Slot 1 (z. B. über den Start-Dialog), Annas Werte dürfen nicht zu ihm wandern.
    await dataStore.savePlayers([{ slot: 1, name: 'Ben', active: true, profileId: benId }]);
    await playLeg(benId, 'Ben', 'S5', 5, false);
    await playLeg(benId, 'Ben', 'S1', 1, false);

    const anna = (await call('GET', `/api/profiles/${annaId}/stats?season=${season}`)).body;
    const ben = (await call('GET', `/api/profiles/${benId}/stats?season=${season}`)).body;
    assert.deepEqual([anna.games_played, anna.games_won, anna.legs_played, anna.legs_won, anna.highest_checkout, anna.max_score], [1, 1, 1, 1, 81, 60]);
    assert.deepEqual([ben.games_played, ben.games_won, ben.legs_played, ben.legs_won, ben.highest_checkout, ben.max_score], [2, 0, 2, 0, 0, 5]);

    const annaHistory = (await call('GET', `/api/profiles/${annaId}/history?season=${season}`)).body;
    const benHistory = (await call('GET', `/api/profiles/${benId}/history?season=${season}`)).body;
    assert.deepEqual(annaHistory.map(leg => [leg.won, leg.checkout]), [[1, 81]]);
    assert.deepEqual(benHistory.map(leg => [leg.won, leg.checkout]), [[0, 0], [0, 0]]);

    const annaSegments = (await call('GET', `/api/profiles/${annaId}/segment-analysis?season=${season}`)).body;
    const benSegments = (await call('GET', `/api/profiles/${benId}/segment-analysis?season=${season}`)).body;
    assert.deepEqual(annaSegments.segments.map(item => item.segment), ['T20']);
    assert.deepEqual(benSegments.segments.map(item => item.segment).sort(), ['S1', 'S5']);

    assert.equal((await call('GET', '/api/profiles/9999/stats')).status, 404);
    assert.equal((await call('GET', `/api/profiles/${annaId}/stats?season=abc`)).status, 400);
  });
});

test('Übersicht zählt Score-Schwellen und Siege nach Profil, Modus und Kategorie', async () => {
    await withApp(async call => {
      const [annaId, benId, eveId] = await dataStore.saveProfiles([{ name: 'Anna' }, { name: 'Ben' }, { name: 'Eve' }]);
      const start = Date.now() - 60000;
      const players = [{ slot: 1, name: 'Anna', profileId: annaId }, { slot: 2, name: 'Ben', profileId: benId }];
      const duel = await dataStore.createDuel({ mode: '501', matchType: 'direct', players, startedAt: start });
      await dataStore.recordDuelLeg({
        duelId: duel.id, mode: '501', winnerSlot: 1, startedAt: start + 2000, endedAt: start + 2000, matchComplete: false,
        players: [{ ...players[0], count100plus: 3, count140plus: 2, count180: 1 }, players[1]]
      });

      for (const [score, kind, offset] of [[120, '100+', 1100], [160, '160er', 1200], [180, '180er', 1300], [170, 'checkout', 1400], [170, 'manual', 1500]]) {
        await dataStore.addHighscore({ player: 'Anna', playerSlot: 1, profileId: annaId, duelId: duel.id, score, kind, ts: start + offset });
      }
      await dataStore.addHighscore({ player: 'Anna', playerSlot: 1, profileId: annaId, duelId: duel.id, score: 160, kind: '160er', ts: start - 1000 });
      await dataStore.recordDuelLeg({
        duelId: duel.id, mode: '501', winnerSlot: 1, startedAt: start + 3000, endedAt: start + 4000,
        players: [{ ...players[0], count100plus: 2, count120plus: 2, count140plus: 1, count160plus: 1, count180: 1 }, players[1]]
      });
      await dataStore.addHighscore({ player: 'Anna', playerSlot: 1, profileId: annaId, duelId: duel.id, score: 180, kind: '180er', ts: start + 3100 });

      const switched = [{ slot: 2, name: 'Anna', profileId: annaId }, { slot: 1, name: 'Ben', profileId: benId }, { slot: 3, name: 'Gast' }];
      const group = await dataStore.createDuel({ mode: '301', matchType: 'group', players: switched, startedAt: start + 5000 });
      await dataStore.recordDuelLeg({
        duelId: group.id, mode: '301', winnerSlot: 2, startedAt: start + 6000, endedAt: start + 7000,
        players: [{ ...switched[0], count100plus: 1, count120plus: 1, count140plus: 0, count160plus: 0 }, switched[1], switched[2]]
      });

      const tournamentPlayers = players.concat([{ slot: 3, name: 'Carol' }, { slot: 4, name: 'Dora' }]);
      const tournament = await dataStore.createTournament({ mode: '301', players: tournamentPlayers });
      const finishMatch = async (duel, matchId, winnerSlot) => {
        const participants = duel.players.map(player => ({
          slot: player.player_slot, name: player.player_name, profileId: player.profile_id,
          count120plus: 0, count160plus: 0
        }));
        await dataStore.recordDuelLeg({ duelId: duel.id, mode: '301', winnerSlot, startedAt: Date.now() - 1000, players: participants });
        return dataStore.advanceTournament(tournament.id, matchId, winnerSlot, participants);
      };
      const semifinal = await finishMatch(tournament.duel, tournament.matchId, 1);
      const final = await finishMatch(semifinal.nextDuel, semifinal.nextMatch.id, 3);
      assert.equal(final.nextDuel.players.find(player => player.player_slot === 1).profile_id, null);
      await finishMatch(final.nextDuel, final.nextMatch.id, 1);
      await dataStore.createTournament({ mode: '301', players });
      await dataStore.savePlayers([{ slot: 1, name: 'Ben', profileId: benId }, { slot: 2, name: 'Anna', profileId: annaId }]);
      for (const [score, kind] of [[100, '100+'], [120, '100+'], [140, '140+'], [160, '160er'], [171, '171er'], [180, '180er']]) {
        await dataStore.addHighscore({ player: 'Anna', profileId: score === 100 ? annaId : null, score, kind, gameMode: '501' });
      }
      await dataStore.addHighscore({ player: 'Anna', score: 160, kind: 'manual' });
      await dataStore.addHighscore({ player: 'Anna', score: 160, kind: 'checkout' });
      await dataStore.addHighscore({ player: 'Eve', profileId: eveId, score: 120, kind: '100+', gameMode: '501' });

      const response = await call('GET', '/api/highscores/overview');
      assert.equal(response.status, 200, JSON.stringify(response.body));
      const metrics = response.body.metrics;
      const value = (metric, mode, category, profileId = annaId) =>
        (metrics[metric].find(entry => entry.profileId === profileId && entry.mode === mode && entry.category === category) || {})[metric] || 0;
      assert.deepEqual(['count100Plus', 'count120Plus', 'count140Plus', 'count160Plus', 'count180'].map(metric => value(metric, 'gesamt', 'all')), [12, 11, 7, 6, 3]);
      assert.deepEqual(['count100Plus', 'count120Plus', 'count140Plus', 'count160Plus', 'count180'].map(metric => value(metric, '501', 'unassigned')), [6, 5, 4, 3, 1]);
      assert.equal(value('count171Plus', 'gesamt', 'unassigned'), 2);
      assert.equal(value('count120Plus', 'gesamt', 'all', eveId), 1);
      assert.ok(response.body.categories.includes('unassigned'));
      assert.deepEqual(['duelWins', 'groupWins', 'tournamentWins'].map(metric => value(metric, 'gesamt', 'all')), [1, 1, 1]);
      assert.equal(value('count120Plus', 'gesamt', 'duel'), 5);
      assert.equal(value('count120Plus', '301', 'all'), 1);
      assert.equal(value('duelWins', '501', 'all'), 1);
      assert.equal(value('duelWins', '301', 'all'), 0);
      assert.equal(value('groupWins', '301', 'group'), 1);
      assert.equal(value('tournamentWins', '301', 'tournament'), 1);
      assert.equal(value('tournamentWins', 'gesamt', 'all', benId), 0);
      assert.equal(metrics.count120Plus.filter(entry => entry.mode === '301' && entry.category === 'all' && entry.profileId === annaId).length, 1);
  });
});

test('Unzugeordnete Scores mit mehrdeutigem Namen werden keinem Profil zugeschlagen', async () => {
  await withApp(async call => {
    const [first, second] = await dataStore.saveProfiles([{ name: 'Sam' }, { name: 'Sam', allowDuplicateName: true }]);
    await dataStore.addHighscore({ player: 'Sam', score: 160, kind: '160er' });
    await dataStore.addHighscore({ player: 'Sam', profileId: second, score: 120, kind: '100+' });
    const response = await call('GET', '/api/highscores/overview');
    assert.equal(response.status, 200);
    const rows = response.body.metrics.count120Plus.filter(row => row.mode === 'gesamt' && row.category === 'all');
    assert.equal(rows.find(row => row.profileId === 'legacy:sam').count120Plus, 1);
    assert.equal(rows.find(row => row.profileId === second).count120Plus, 1);
    assert.equal(rows.some(row => row.profileId === first), false);
  });
});

test('Live gespielte Aufnahmen werden nach Leg-Ende vollständig in den neuen Schwellen gespeichert', async () => {
  await withApp(async call => {
    const [aliceId] = await dataStore.saveProfiles([{ name: 'Alice' }]);
    await dataStore.savePlayers([{ slot: 1, name: 'Alice', active: true, profileId: aliceId }]);
    const started = await call('POST', '/api/duels/start', { matchType: 'single', mode: '301', checkoutRule: 'single', playerSlots: [1] });
    assert.equal(started.status, 200);
    assert.ok(started.body.game.startedAt > 0);
    for (const points of [60, 60, 40]) {
      assert.equal((await call('POST', '/api/live/throw', { playerIndex: 0, points })).status, 200);
    }
    await wait(800);
    assert.equal((await call('GET', '/api/live/state')).body.game.turnId, 2);
    let finished;
    for (const points of [60, 60, 21]) {
      finished = await call('POST', '/api/live/throw', { playerIndex: 0, points });
      assert.equal(finished.status, 200);
    }
    assert.equal(finished.body.game.status, 'leg-finished', JSON.stringify(finished.body));
    await wait(500);
    const storedDuel = await dataStore.getDuel(started.body.game.duelId);
    assert.equal(storedDuel.status, 'finished', JSON.stringify(storedDuel));
    assert.equal(storedDuel.players[0].profile_id, aliceId, JSON.stringify(storedDuel.players));
    const storedPlayer = storedDuel.legs[0].players[0];
    assert.equal(storedDuel.legs[0].started_at, started.body.game.startedAt);
    const storedThrows = await dataStore.sqlite.get('SELECT COUNT(*) AS count FROM player_throw_segments WHERE duel_id = ? AND duel_leg_id = ?', [storedDuel.id, storedDuel.legs[0].id]);
    assert.equal(storedThrows.count, 6);
    assert.deepEqual([storedPlayer.count_100plus, storedPlayer.count_120plus, storedPlayer.count_140plus, storedPlayer.count_160plus], [2, 2, 2, 1], JSON.stringify(finished.body.players[0].throws));
    const overview = await call('GET', '/api/highscores/overview');
    assert.equal(overview.status, 200);
    const alice = overview.body.profileStats.find(entry => entry.profileId === aliceId);
    assert.deepEqual([alice.count100Plus, alice.count120Plus, alice.count140Plus, alice.count160Plus], [2, 2, 2, 1]);
  });
});

test('Shanghai: matrix, undo, independent targets and immediate win', async () => {
  await withApp(async call => {
    const start = await call('POST', '/api/live/start', { mode: 'shanghai', playerSlots: [1, 2] });
    assert.equal(start.body.game.mode, 'shanghai');
    const dart = async code => {
      const result = await applyArduinoThrowFromMatrix({ code });
      assert.equal(result.ok, true, JSON.stringify(result));
      return (await call('GET', '/api/live/state')).body;
    };
    const first = start.body.game.activePlayer;
    const second = 1 - first;
    assert.equal((await dart(102)).players[first].totalScored, 0);
    assert.equal((await dart(301)).players[first].totalScored, 3);
    const undo = await call('POST', '/api/live/undo');
    assert.equal(undo.status, 200);
    assert.equal(undo.body.players[first].totalScored, 0);
    await dart(101);
    await dart(102);
    await wait(450);
    const next = await dart(301);
    assert.equal(next.players[second].totalScored, 3);
    assert.equal(next.players[first].totalScored, 3);
    await dart(102);
    const end = await dart(203);
    assert.equal(end.game.status, 'leg-finished');
    assert.equal(end.lastAction.winnerSlot, end.players[second].slot);
    assert.equal(end.players[second].totalScored, 11);
    assert.equal(end.lastAction.shanghaiResult, 'Shanghai');
  });
});

test('Shanghai: seven full rounds, wrong fields and shared win', async () => {
  await withApp(async call => {
    const start = await call('POST', '/api/live/start', { mode: 'shanghai', playerSlots: [1, 2] });
    let state = start.body;
    for (let turn = 0; turn < 14; turn++) {
      const result = await call('POST', '/api/live/throw', {
        playerIndex: state.game.activePlayer, points: turn < 2 ? 2 : 1, segment: turn < 2 ? 'D1' : 'S1'
      });
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(result.body.players[state.game.activePlayer].totalScored, 2);
      const next = await call('POST', '/api/live/next-player');
      assert.equal(next.status, 200);
      state = next.body;
      assert.equal(state.game.status === 'leg-finished', turn === 13);
    }
    assert.equal(state.game.throwRound, 7);
    assert.deepEqual(state.lastAction.winnerSlots.sort(), [1, 2]);
  });
});

test('Shanghai: hints, bull, and turn boundaries', () => {
  const shanghai = require('../modes/shanghai');
  const board = require('../modes/shanghai/live');
  const player = { throws: [], totalScored: 0 };
  const game = { activePlayer: 0, currentThrow: 0, throwRound: 1 };
  const state = { game, players: [player] };
  const hit = (segment, turnId) => {
    const points = shanghai.score(player, segment);
    player.throws.push({ segment, points, turnId });
    game.currentThrow = (game.currentThrow % 3) + 1;
    player.totalScored += points;
  };
  hit('S1', 1);
  hit('S2', 1);
  hit('S3', 1);
  hit('T4', 2);
  hit('S5', 2);
  assert.equal(board.hint(player, game), 'D6');
  hit('T6', 2);
  assert.equal(shanghai.winners(state, false), null);
  for (let n = 7; n <= 20; n++) hit('S' + n, Math.ceil(n / 3));
  assert.equal(shanghai.target(player), 'Bull');
  assert.equal(shanghai.score(player, 'S25'), 25);
  hit('DBULL', 7);
  assert.equal(player.totalScored, 280);
  assert.equal(shanghai.winners({ game: { ...game, throwRound: 7 }, players: [player] }, true).reason, 'Punktsieg');
  assert.equal(shanghai.manualSegment({ number: 2, multiplier: 3 }, 6), 'T2');
  assert.equal(shanghai.manualSegment({ segment: 'S6' }, 12), null);
});

test('Shanghai: Startdialog mit Gast, Profil und Slot, Spielerwechsel und neues Leg', async () => {
  await withApp(async call => {
    const Shanghai = require('../modes/shanghai/live');
    const [profileId] = await dataStore.saveProfiles([{ name: 'Dana', color: '#123456' }]);
    const start = await call('POST', '/api/duels/start', {
      mode: 'shanghai', matchType: 'group', bestOf: 3, keepOrder: true,
      participants: [{ name: 'Gast Max' }, { profileId }, { slot: 2 }]
    });
    assert.equal(start.status, 200, JSON.stringify(start.body));
    const { game, players } = start.body;
    assert.equal(game.mode, 'shanghai');
    assert.equal(game.matchType, 'group');
    assert.equal(game.bestOf, 3);
    assert.deepEqual(players.map(p => p.name), ['Gast Max', 'Dana', 'Bob']);
    assert.equal(game.activePlayer, 0);
    assert.deepEqual(players.map(Shanghai.target), [1, 1, 1]);

    const dart = await call('POST', '/api/live/throw', { playerSlot: players[0].slot, points: 2, segment: 'D1' });
    assert.equal(dart.status, 200);
    await call('POST', '/api/live/next-player');
    const state = (await call('GET', '/api/live/state')).body;
    assert.equal(state.game.activePlayer, 1);
    assert.deepEqual(Shanghai.nextPlayers(state.players, state.game.activePlayer).map(p => p.name), ['Bob', 'Gast Max']);
    assert.deepEqual(state.players.map(Shanghai.target), [2, 1, 1]);
    assert.deepEqual(state.players.map(p => p.totalScored), [2, 0, 0]);

    const next = await call('POST', '/api/live/reset', { carryLegs: true });
    assert.equal(next.body.game.mode, 'shanghai');
    assert.equal(next.body.game.activePlayer, 1);
    assert.equal(next.body.game.throwRound, 1);
    assert.deepEqual(next.body.players.map(Shanghai.target), [1, 1, 1]);
    assert.deepEqual(next.body.players.map(p => p.totalScored), [0, 0, 0]);
  });
});

test('Shanghai: shared wins count for both profiles and highscore totals stay separate from turns', async () => {
  await withApp(async call => {
    const [a, b] = await dataStore.saveProfiles([{ name: 'Sandy' }, { name: 'Alex' }]);
    const start = await call('POST', '/api/duels/start', {
      mode: 'shanghai', matchType: 'direct', bestOf: 1, keepOrder: true,
      participants: [{ profileId: a }, { profileId: b }]
    });
    assert.equal(start.status, 200, JSON.stringify(start.body));
    const { duelId } = start.body.game;
    for (let turn = 0; turn < 14; turn++) {
      const value = Math.floor(turn / 2) + 1;
      const dart = await call('POST', '/api/live/throw', { playerIndex: turn % 2, points: value, segment: 'S' + value });
      assert.equal(dart.status, 200, JSON.stringify(dart.body));
      const next = await call('POST', '/api/live/next-player');
      assert.equal(next.status, 200);
    }
    await wait(300);
    const duel = await dataStore.getDuel(duelId);
    assert.equal(duel.status, 'finished');
    assert.deepEqual(duel.legs[0].players.map(p => Number(p.won)), [1, 1]);
    const scores = (await dataStore.getHighscores(500, 'shanghai')).filter(row => Number(row.duelId) === duelId);
    assert.deepEqual(scores.map(row => Number(row.profileId)).sort(), [a, b].sort());
    assert.ok(scores.every(row => row.legWin && row.kind === 'shanghai' && row.score === 28));
    const candidates = await dataStore.getDailyHighscoreCandidates(0);
    assert.ok(!candidates.some(row => row.kind === 'shanghai'));
    for (const id of [a, b]) {
      const stats = (await call('GET', '/api/profiles/' + id + '/stats')).body;
      assert.deepEqual([stats.games_played, stats.games_won, stats.legs_won, stats.total_scored, stats.max_score,
        stats.checkout_attempts, stats.checkout_success], [1, 1, 1, 28, 7, 0, 0]);
    }
  });
});
