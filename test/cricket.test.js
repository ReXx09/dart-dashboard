const test = require('node:test');
const assert = require('node:assert/strict');
const { applyCricketHit, defaultPlayerCricketState, rebuildCricketState } = require('../modes/cricket');

function players(count) {
  return Array.from({ length: count }, (_, index) => ({
    slot: index + 1,
    ...defaultPlayerCricketState('cricket'),
    throws: []
  }));
}

test('Cricket zählt bei drei Spielern bis alle Gegner eine Zahl geschlossen haben', () => {
  const [alice, bob, carol] = players(3);
  const all = [alice, bob, carol];
  assert.equal(applyCricketHit(alice, all, 20, 2), 0);
  assert.equal(applyCricketHit(bob, all, 20, 3), 0);
  assert.equal(applyCricketHit(alice, all, 20, 3), 40);
  assert.equal(applyCricketHit(alice, all, 20, 2), 40);
  assert.equal(applyCricketHit(carol, all, 20, 3), 0);
  assert.equal(applyCricketHit(alice, all, 20, 3), 0);
  assert.equal(alice.cricketPoints, 80);
  assert.equal(alice.totalScored, 80);
});

test('Cricket erhält die Wertung für Solo, Duell und vier Spieler', () => {
  for (const count of [1, 2, 4]) {
    const all = players(count);
    const [alice, ...opponents] = all;
    applyCricketHit(alice, all, 25, 2);
    assert.equal(applyCricketHit(alice, all, 25, 2), 25);
    if (opponents.length) {
      for (const opponent of opponents) {
        applyCricketHit(opponent, all, 25, 2);
        applyCricketHit(opponent, all, 25, 1);
      }
      assert.equal(applyCricketHit(alice, all, 25, 2), 0);
    } else {
      assert.equal(applyCricketHit(alice, all, 25, 2), 50);
    }
  }
});

test('Cricket-Neuberechnung berücksichtigt bei drei Spielern noch offene Gegner', () => {
  const all = players(3);
  all[0].throws = [
    { segment: 'T20', ts: 1 },
    { segment: 'T20', ts: 4 },
    { segment: 'D20', ts: 6 }
  ];
  all[1].throws = [{ segment: 'T20', ts: 2 }];
  all[2].throws = [{ segment: 'T20', ts: 5 }];
  rebuildCricketState({ game: { mode: 'cricket' }, players: all });
  assert.equal(all[0].cricketPoints, 60);
  assert.equal(all[0].throws[1].cricketPointsAwarded, 60);
  assert.equal(all[0].throws[2].cricketPointsAwarded, 0);
});
