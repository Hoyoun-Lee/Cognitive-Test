import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPointInVisionCone, hasLineOfSight, isPointInVisionCone } from './raycast';
import {
  assignAgentMovePath,
  createInitialWorldState,
  createSnapshot,
  executeSyncOrders,
  getWatchersForPoint,
  restoreSnapshot,
  stepSimulation,
  toggleAgentCrouch,
  toggleAgentDragBody,
  triggerAbility,
} from './simulation';
import type { Rect, SmokeCloud } from './types';

test('vision cone raycast and 2-tier distance classification work accurately', () => {
  const walls: Rect[] = [{ x: 300, y: 200, w: 30, h: 120 }];
  const origin = { x: 200, y: 260 };

  assert.equal(isPointInVisionCone({ x: 360, y: 260 }, origin, 0, Math.PI / 2, 260, walls, []), false);
  assert.equal(isPointInVisionCone({ x: 360, y: 145 }, origin, 0, Math.PI / 2, 260, walls, []), true);

  const smokes: SmokeCloud[] = [{ id: 'smk', pos: { x: 295, y: 190 }, radius: 75, remaining: 5, maxDuration: 5 }];
  assert.equal(hasLineOfSight(origin, { x: 360, y: 145 }, walls, smokes), false);

  assert.equal(classifyPointInVisionCone({ x: 280, y: 260 }, origin, 0, Math.PI / 2, 240, 0.54, [], []), 'near');
  assert.equal(classifyPointInVisionCone({ x: 380, y: 260 }, origin, 0, Math.PI / 2, 240, 0.54, [], []), 'outer');
});

test('crouching conceals agent in outer vision zone and body hiding conceals downed guard', () => {
  const state = createInitialWorldState(0, 'playing');
  const viper = state.agents.find((a) => a.id === 'viper')!;
  const guard = state.enemies[0];

  guard.waypoints = [{ x: guard.pos.x, y: guard.pos.y }];
  guard.facing = 0;
  guard.visionRange = 240;
  guard.nearRatio = 0.52;
  viper.pos = { x: guard.pos.x + 175, y: guard.pos.y };
  viper.crouched = true;

  for (let i = 0; i < 20; i++) {
    stepSimulation(state, 0.05, null);
  }
  assert.equal(state.status, 'playing', 'Crouched agent must remain undetected in outer cone');
  assert.equal(guard.alertTimer, 0);

  toggleAgentCrouch(state, 'viper');
  assert.equal(viper.crouched, false);
  stepSimulation(state, 0.05, null);
  assert.ok(guard.alertTimer > 0, 'Standing agent in outer cone must raise detection gauge');

  guard.state = 'DOWNED';
  guard.hiddenInCover = false;
  viper.pos = { x: guard.pos.x + 10, y: guard.pos.y };
  assert.equal(toggleAgentDragBody(state, 'viper'), true);
  assert.equal(viper.draggingEnemyId, guard.id);

  const cz = state.coverZones[0];
  viper.pos = { x: cz.pos.x + 24, y: cz.pos.y };
  stepSimulation(state, 0.05, null);
  toggleAgentDragBody(state, 'viper');
  assert.equal(viper.draggingEnemyId, null);
  assert.equal(guard.hiddenInCover, true);
});

test('Armored Heavy Officer rejects solo attacks unless EMP/Sync/Trap, and Sync Mode executes multi-agent takedowns', () => {
  const s2 = createInitialWorldState(1, 'playing');
  const raven = s2.agents.find((a) => a.id === 'raven')!;
  const viperS2 = s2.agents.find((a) => a.id === 'viper')!;
  const foxS2 = s2.agents.find((a) => a.id === 'fox')!;
  const heavy = s2.enemies.find((e) => e.archetype === 'heavy')!;
  s2.walls = [];

  // Solo sleep dart deflected
  raven.pos = { x: heavy.pos.x - 160, y: heavy.pos.y };
  triggerAbility(s2, raven, 'sleep_dart', heavy.pos, heavy, null);
  assert.notEqual(heavy.state, 'DOWNED', 'Heavy officer must deflect solo tranquilizer dart');

  // Solo Viper dash rejected while heavy is awake
  viperS2.pos = { x: heavy.pos.x + 65, y: heavy.pos.y };
  assert.equal(triggerAbility(s2, viperS2, 'dash_takedown', heavy.pos, heavy, null), false);

  // EMP disables Heavy Officer -> Viper can dash takedown & claim Keycard!
  foxS2.pos = { x: heavy.pos.x - 100, y: heavy.pos.y };
  assert.equal(triggerAbility(s2, foxS2, 'emp', heavy.pos, heavy, null), true);
  assert.equal(heavy.state, 'DISABLED');
  assert.equal(triggerAbility(s2, viperS2, 'dash_takedown', heavy.pos, heavy, null), true);
  for (let i = 0; i < 15; i++) stepSimulation(s2, 0.04, null);
  assert.equal(heavy.state, 'DOWNED');
  assert.equal(s2.keycardObtained, true, 'Neutralizing Keycard Heavy Officer must unlock Keycard');

  // Stage 1 Sync Mode simultaneous execution
  const state = createInitialWorldState(0, 'playing');
  const viper = state.agents.find((a) => a.id === 'viper')!;
  const ravenS1 = state.agents.find((a) => a.id === 'raven')!;
  const g1 = state.enemies[0];
  const g2 = state.enemies[1];

  viper.pos = { x: g1.pos.x - 75, y: g1.pos.y };
  ravenS1.pos = { x: g2.pos.x - 160, y: g2.pos.y };
  state.walls = [];

  state.syncMode = true;
  viper.queued = { moveTo: null, ability: 'dash_takedown', targetPos: { ...g1.pos }, targetEnemyId: g1.id };
  ravenS1.queued = { moveTo: null, ability: 'sleep_dart', targetPos: { ...g2.pos }, targetEnemyId: g2.id };

  assert.equal(executeSyncOrders(state, null), true);
  for (let i = 0; i < 20; i++) {
    stepSimulation(state, 0.04, null);
  }

  assert.equal(g1.state, 'DOWNED');
  assert.equal(g2.state, 'DOWNED');
  assert.equal(state.syncCombos, 1);
});

test('FuseBox disables linked LaserGate & Camera, and Environmental Trap causes safe accident takedowns', () => {
  const state = createInitialWorldState(0, 'playing');
  state.enemies.forEach((e) => {
    if (e.archetype !== 'camera') {
      e.state = 'DOWNED';
      e.hiddenInCover = true;
    }
  });
  const fox = state.agents.find((a) => a.id === 'fox')!;
  const fuse = state.fuseBoxes[0];
  const gate = state.laserGates[0];
  const cam = state.enemies.find((e) => e.id === 's1_cam1')!;

  assert.equal(gate.active, true);
  fox.pos = { ...fuse.pos };
  for (let i = 0; i < 20; i++) {
    stepSimulation(state, 0.05, null);
  }
  assert.equal(fuse.hackProgress, 0, 'Hacking must wait ~1.6s before starting');
  assert.equal(fuse.hacked, false);

  for (let i = 0; i < 40; i++) {
    stepSimulation(state, 0.05, null);
  }
  assert.equal(fuse.hacked, true);
  assert.equal(gate.active, false, 'Hacking FuseBox must disable linked LaserGate');
  assert.equal(cam.state, 'DISABLED', 'Hacking FuseBox must disable linked Camera');

  // Environmental Accident Trap test
  const s1 = createInitialWorldState(0, 'playing');
  s1.walls = [];
  const trap = s1.envTraps[0];
  const victim = s1.enemies[0];
  victim.pos = { ...trap.pos };
  const watcher = s1.enemies[1];
  watcher.pos = { x: trap.pos.x + 120, y: trap.pos.y };
  watcher.facing = Math.PI;

  const watchers = getWatchersForPoint(s1, victim.pos, victim.id);
  assert.ok(watchers.length >= 1, 'Watcher looking at victim must be reported by getWatchersForPoint');

  fox.pos = { ...trap.triggerPos };
  s1.agents.find((a) => a.id === 'viper')!.pos = { ...trap.triggerPos };
  assert.equal(toggleAgentDragBody(s1, 'viper'), true);
  assert.equal(trap.triggered, true);
  assert.equal(victim.state, 'DOWNED');
  assert.equal(victim.accidentDowned, true);

  for (let i = 0; i < 20; i++) stepSimulation(s1, 0.05, null);
  assert.equal(s1.status, 'playing', 'Accident victims must NOT trigger body-discovery Game Over');
});

test('Objective hack unlocks extraction victory and rewind snapshot restores clean state', () => {
  const state = createInitialWorldState(0, 'playing');
  const fox = state.agents.find((a) => a.id === 'fox')!;
  const snap = createSnapshot(state);

  state.enemies.forEach((e) => (e.state = 'DOWNED'));
  fox.pos = { ...state.objectivePos };

  for (let i = 0; i < 20; i++) {
    stepSimulation(state, 0.05, null);
  }
  assert.equal(state.objectiveProgress, 0, 'Objective hack must wait ~1.6s before starting');

  for (let i = 0; i < 40; i++) {
    stepSimulation(state, 0.05, null);
  }
  assert.equal(state.objectiveDone, true);

  fox.pos = { ...state.extractionPos };
  stepSimulation(state, 0.05, null);
  assert.equal(state.status, 'gameover');
  assert.equal(state.outcome, 'victory');

  restoreSnapshot(state, snap);
  assert.equal(state.status, 'playing');
  assert.equal(state.objectiveDone, false);
});

test('crouching slows movement to half speed and guard AI traits react distinctly to noise', () => {
  const state = createInitialWorldState(0, 'playing');
  state.walls = [];
  state.enemies.forEach((e) => {
    e.state = 'DOWNED';
    e.hiddenInCover = true;
  });

  const viper = state.agents.find((a) => a.id === 'viper')!;
  const startStand = { ...viper.pos };
  for (let i = 0; i < 10; i++) stepSimulation(state, 0.05, null, { x: 1, y: 0 });
  const standDist = viper.pos.x - startStand.x;

  toggleAgentCrouch(state, 'viper');
  const startCrouch = { ...viper.pos };
  for (let i = 0; i < 10; i++) stepSimulation(state, 0.05, null, { x: 1, y: 0 });
  const crouchDist = viper.pos.x - startCrouch.x;

  assert.ok(Math.abs(crouchDist / standDist - 0.5) < 0.05, `Expected ~0.5x crouch speed, got ${crouchDist / standDist}`);

  // Distinct guard AI traits on decoy/noise
  const s1 = createInitialWorldState(0, 'playing');
  s1.walls = [];
  const vigilant = s1.enemies.find((e) => e.aiTrait === 'vigilant')!;
  const nervous = s1.enemies.find((e) => e.aiTrait === 'nervous')!;
  const vigStart = { ...vigilant.pos };
  const nervStart = { ...nervous.pos };
  const decoyPos = { x: (vigStart.x + nervStart.x) / 2, y: (vigStart.y + nervStart.y) / 2 };

  const fox = s1.agents.find((a) => a.id === 'fox')!;
  fox.pos = { x: decoyPos.x - 100, y: decoyPos.y };
  assert.equal(triggerAbility(s1, fox, 'decoy', decoyPos, null, null), true);

  assert.equal(vigilant.holdPost, true, 'Vigilant guard must hold post on distant decoy');
  assert.equal(nervous.holdPost, false, 'Nervous guard must leave patrol to investigate decoy');

  for (let i = 0; i < 15; i++) stepSimulation(s1, 0.05, null);
  assert.equal(vigilant.pos.x, vigStart.x, 'Vigilant guard stays planted while turning toward noise');
  assert.ok(Math.hypot(nervous.pos.x - nervStart.x, nervous.pos.y - nervStart.y) > 10, 'Nervous guard walks toward decoy');
});

test('click-to-move routes around walls via A* and guards relocate when a watched partner vanishes', () => {
  // 1. A* wall routing test
  const state = createInitialWorldState(0, 'playing');
  state.enemies.forEach((e) => {
    e.state = 'DOWNED';
    e.hiddenInCover = true;
  });
  const viper = state.agents.find((a) => a.id === 'viper')!;
  viper.pos = { x: 140, y: 200 };
  const destAcrossWall = { x: 295, y: 200 }; // wall is at x: 205..239, y: 125..300
  assignAgentMovePath(state, viper, destAcrossWall);
  assert.ok(viper.movePath.length >= 2, 'Path across wall must route through multiple waypoints');

  for (let i = 0; i < 65; i++) {
    stepSimulation(state, 0.05, null);
  }
  assert.ok(Math.hypot(viper.pos.x - destAcrossWall.x, viper.pos.y - destAcrossWall.y) < 12, 'Agent must reach destination around wall');

  // 2. Missing colleague inspection: guard notices visible partner vanished -> walks over -> inspects -> returns to original post
  const s1 = createInitialWorldState(0, 'playing');
  const pairL = s1.enemies.find((e) => e.id === 's1_pair_l')!;
  const pairR = s1.enemies.find((e) => e.id === 's1_pair_r')!;
  const pairROrigHome = { ...pairR.homePos };
  const pairLOrigHome = { ...pairL.homePos };
  pairL.state = 'DOWNED';
  pairL.hiddenInCover = true; // body hidden in cover; spot is now empty
  pairL.pos = { x: 895, y: 410 };

  stepSimulation(s1, 0.05, null);
  assert.equal(pairR.state, 'SUSPICIOUS', 'Watcher seeing empty partner spot must turn SUSPICIOUS');

  // Walk over to missing colleague's spot
  let minDistToMissing = Infinity;
  for (let i = 0; i < 95; i++) {
    stepSimulation(s1, 0.05, null);
    const d = Math.hypot(pairR.pos.x - pairLOrigHome.x, pairR.pos.y - pairLOrigHome.y);
    if (d < minDistToMissing) minDistToMissing = d;
  }
  assert.ok(minDistToMissing < 42, `Guard must walk over near missing partner spot (closest=${minDistToMissing})`);

  // Finish inspecting and walk back to original post
  for (let i = 0; i < 160; i++) {
    stepSimulation(s1, 0.05, null);
  }
  assert.equal(pairR.state, 'PATROL', 'Guard must return to PATROL after inspection');
  assert.ok(
    Math.hypot(pairR.pos.x - pairROrigHome.x, pairR.pos.y - pairROrigHome.y) < 16,
    'Guard must return to original post to resume guarding'
  );

  // 2b. Patrolling guard sees colleague in cone during patrol -> colleague is killed/hidden -> patrol guard checks & returns to patrol
  const s2 = createInitialWorldState(1, 'playing');
  const patrolMid = s2.enemies.find((e) => e.id === 's2_patrol_mid')!;
  const kramer = s2.enemies.find((e) => e.id === 's2_heavy_kramer')!;
  const kramerPos = { ...kramer.pos };
  for (let i = 0; i < 45; i++) stepSimulation(s2, 0.05, null);
  assert.ok(patrolMid.seenAllies['s2_heavy_kramer'], 'Patrolling guard must record visible colleague in cone');

  kramer.state = 'DOWNED';
  kramer.hiddenInCover = true;
  kramer.pos = { x: 780, y: 325 };
  let noticedKramerMissing = false;
  let reachedKramerSpot = false;
  for (let i = 0; i < 260; i++) {
    stepSimulation(s2, 0.05, null);
    if (patrolMid.state === 'SUSPICIOUS') noticedKramerMissing = true;
    if (noticedKramerMissing && Math.hypot(patrolMid.pos.x - kramerPos.x, patrolMid.pos.y - kramerPos.y) < 42) {
      reachedKramerSpot = true;
      break;
    }
  }
  assert.equal(noticedKramerMissing, true, 'Patrol guard must notice visible colleague vanished');
  assert.equal(reachedKramerSpot, true, 'Patrol guard must approach missing colleague spot');

  for (let i = 0; i < 160; i++) stepSimulation(s2, 0.05, null);
  assert.equal(patrolMid.state, 'PATROL', 'Patrol guard must resume normal PATROL after inspecting');

  // 3. Stage outdoor -> indoor narrative progression check
  assert.equal(s1.environment, 'outdoor', 'OP-01 must be rainy outdoor courtyard');
  const s3 = createInitialWorldState(2, 'playing');
  assert.equal(s2.environment, 'indoor', 'OP-02 must transition indoors');
  assert.equal(s3.environment, 'indoor', 'OP-03 must remain indoors');
  assert.ok(s2.coverZones.some((c) => c.kind === 'server' || c.kind === 'crate'), 'Indoor OP-02 uses server/crate cover bays');
});

