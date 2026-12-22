import { createSetupUI } from './ui/SetupUI';
import { MapRenderer } from './ui/MapRenderer';
import { bearing, clockDirection, drawDial } from './ui/Compass';
import { GameState } from './game/GameState';
import { ForestScene, tileToWorld, CELL } from './rendering/ForestScene';
import { AudioManager } from './audio/AudioManager';
import {
  ITEMS,
  canMakeFire,
  packCalories,
  selectedKnife,
  knifePower,
  type Inventory,
} from './game/items';
import { getTile } from './world/WorldGenerator';
import { fmt } from './utils/math';
import phrases from '../config/phrases.json';
import balance from '../config/balance.json';
import { ACHIEVEMENTS, achievementById } from './game/achievements';
import { ACHIEVEMENT_ICONS, hydrateIcons, icon } from './ui/icons';
import { COMPACT_QUERY, THEME } from './ui/theme';
import { attachPinch } from './ui/gestures';
import { $, askRestart, setHtml, setText, show } from './ui/dom';
import * as THREE from 'three';

let game: GameState | null = null;
let scene: ForestScene | null = null;
let mapUi: MapRenderer | null = null;
let audio = new AudioManager();
let mapOpen = false;
let compassOpen = false;
let lastToast = 0;
let keys = new Set<string>();
let lastMove = 0;
let pendingSeed = 0;
let lastClickAt = 0;
let lastClickTile = { x: -999, y: -999 };
let heardIndigestion = 0;
let heardCough = 0;
let lastClearedCount = 0;
let campOpen = false;
let round = 0;

type ToastKind = 'note' | 'warn' | 'ach';

/** Сообщения журнала, которые показываем как предупреждение */
const WARN_TEXT = /кабан|телефон сел|не хватает|нечем|нечего|нельзя|кончил|травм|сбоит|дождь \(/i;

function toast(text: string, kind: ToastKind = 'note', ico?: string) {
  const t = $('toast');
  t.innerHTML = `${icon(ico ?? (kind === 'warn' ? 'alert' : 'journal'))}<span></span>`;
  t.querySelector('span')!.textContent = text;
  t.classList.toggle('ach', kind === 'ach');
  t.classList.toggle('warn', kind === 'warn');
  t.classList.add('show');
  lastToast = performance.now() + (kind === 'ach' ? 4800 : 3600);
}

/** Раскрывающиеся панели телефона: показатели с журналом и «Ещё» */
function setPanel(name: 'hud' | 'more', on: boolean) {
  const box = name === 'hud' ? $('fieldUi') : $('toolbar');
  const btn = name === 'hud' ? $('hudToggle') : $('toolMoreBtn');
  box.classList.toggle(name === 'hud' ? 'open' : 'more-open', on);
  btn.setAttribute('aria-expanded', String(on));
  btn.querySelector('.ico')!.outerHTML = icon(on ? 'close' : name === 'hud' ? 'journal' : 'more');
}

function closePanels(): boolean {
  const any = $('fieldUi').classList.contains('open') || $('toolbar').classList.contains('more-open');
  setPanel('hud', false);
  setPanel('more', false);
  return any;
}

function flushAchievements() {
  if (!game || !game.pendingAchievements.length) return;
  // Одна ачивка за раз — остальные в следующих кадрах после тоста
  if (performance.now() < lastToast) return;
  const id = game.pendingAchievements.shift()!;
  const a = achievementById(id);
  toast(`Ачивка: ${a.title}`, 'ach', ACHIEVEMENT_ICONS[id]);
}

function renderAchievementsPanel() {
  const unlocked = game?.unlockedAchievements ?? new Set();
  const n = unlocked.size;
  $('achievementsProgress').textContent = `Открыто ${n} из ${ACHIEVEMENTS.length}`;
  $('achievementsList').innerHTML = ACHIEVEMENTS.map((a) => {
    const on = unlocked.has(a.id);
    return `<div class="item-card ach-row${on ? '' : ' locked'}">
      <span class="item-ico">${icon(on ? ACHIEVEMENT_ICONS[a.id] : 'lock')}</span>
      <span class="desc"><b>${a.title}</b><small>${a.desc}</small></span>
    </div>`;
  }).join('');
}

function openAchievements() {
  renderAchievementsPanel();
  show($('achievementsOverlay'), true);
}

function setBar(name: string, pct: number, label: string, crit: boolean) {
  const fill = $('bar' + name);
  const width = `${clampPct(pct).toFixed(1)}%`;
  if (fill.style.width !== width) fill.style.width = width;
  setText('hud' + name, label);
  fill.closest('.bar')!.classList.toggle('crit', crit);
}

function clampPct(v: number) {
  return Math.max(0, Math.min(100, v));
}

function updateToolbar() {
  if (!game) return;
  const g = game;
  document.querySelectorAll('.toolbar button[data-need]').forEach((btn) => {
    const need = (btn as HTMLElement).dataset.need!;
    let ok = false;
    if (need === 'phone') ok = g.phone > 0;
    else if (need === 'bank') ok = !!g.inv.bank && !g.bankUsed;
    else ok = !!(g.inv as Record<string, number>)[need];
    btn.classList.toggle('hidden-need', !ok);
  });
  $('toolbar').classList.toggle('has-axe', !!g.inv.axe);
  setText('countFood', String((g.inv.snickers || 0) + (g.inv.nuts || 0)));
  setText('countWater', String(g.inv.water || 0));
  document.querySelector('[data-act="torch"]')!.setAttribute('aria-pressed', String(g.torchOn));
  updateDock();
}

let dockHeight = -1;

/** Высота, занятая панелью действий снизу. Боковая панель (телефон горизонтально) низ не занимает */
function updateDock() {
  const bar = $('toolbar').getBoundingClientRect();
  if (bar.width < 2) return;
  const h = bar.width > window.innerWidth / 2 ? Math.round(bar.height) : 0;
  if (h === dockHeight) return;
  dockHeight = h;
  document.documentElement.style.setProperty('--dock-b', `${h}px`);
}

function updateHUD() {
  if (!game) return;
  const g = game;
  setText('hudTime', g.clock);
  setText('hudDay', String(g.day));
  setText('hudWeight', g.weight.toFixed(2) + ' кг');
  setText('hudParty', String(g.party.length));
  setText('hudVis', String(Math.round(g.visibility() * balance.cellMeters)));
  show($('hudRain'), g.raining);
  show($('rainOverlay'), g.raining);
  show($('hudRun'), g.running);
  show($('hudInjury'), g.injury > 5);
  setText('hudInjuryVal', `травма ${Math.round(g.injury)}%`);

  const pct = (v: number) => Math.round(v) + '%';
  setBar('Energy', (g.energy / 1600) * 100, fmt(g.energy), g.energy < 240);
  setBar('Stamina', g.stamina, pct(g.stamina), g.stamina < 20);
  setBar('Water', g.water, pct(g.water), g.water < 20);
  setBar('Wet', g.wet, pct(g.wet), g.wet > 75);
  setBar('Rage', g.rage, pct(g.rage), g.rage > 75);
  setBar('Sanity', g.sanity, pct(g.sanity), g.sanity < 25);
  setBar('Phone', g.phone, pct(g.phone), g.phone < 15);

  const foodKcal = packCalories({
    snickers: g.inv.snickers || 0,
    nuts: g.inv.nuts || 0,
    stew: g.inv.stew || 0,
    water: 0,
  } as Inventory);
  setHtml(
    $('hudSupplies'),
    supplyChip('snickers', g.inv.snickers || 0, 'Сникерсы') +
      supplyChip('nuts', g.inv.nuts || 0, 'Орехи') +
      supplyChip('stew', g.inv.stew || 0, 'Тушёнка') +
      supplyChip('water', g.inv.water || 0, 'Вода') +
      `<span class="supply-kcal" title="Калорийность припасов">${fmt(foodKcal)} ккал</span>`,
  );

  setText('statSteps', fmt(g.stats.steps));
  setText('statKm', g.stats.km.toFixed(2) + ' км');
  setText('statAvgSpeed', g.averageSpeedKmh().toFixed(1) + ' км/ч');
  setText('statCurSpeed', g.currentSpeedKmh().toFixed(1) + ' км/ч');
  setText('statTripTime', g.tripTimeLabel());
  setText('statBurn', fmt(g.stats.burn));
  setText('statPoints', String(g.stats.points));
  setText('statParty', g.party.length + ' чел.');

  setHtml(
    $('journal'),
    g.logs
      .slice(0, 60)
      .map((l) => `<div class="row"><span class="t">${l.time}</span>${l.text.replace(/^Ачивка: \S+ /, 'Ачивка: ')}</div>`)
      .join(''),
  );

  updateToolbar();
  flushAchievements();

  if (g.voiceQueue.length) {
    audio.flushQueue(g.voiceQueue);
  }
}

function supplyChip(ico: string, n: number, title: string) {
  return `<span class="chip" title="${title}">${icon(ico)}<b>${n}</b></span>`;
}

function wrapLog() {
  if (!game) return;
  const orig = game.log.bind(game);
  game.log = (text: string, showMsg = true, voice?: string) => {
    const r = orig(text, showMsg, voice);
    // В лагере реплики уже видны в журнале встречи
    if (showMsg && r && !campOpen) toast(text, WARN_TEXT.test(text) ? 'warn' : 'note');
    updateHUD();
    return r;
  };
}

function startGame(hour: number, inv: Inventory, seed: number) {
  audio.unlock();
  heardIndigestion = heardCough = lastClearedCount = 0;
  pendingSeed = seed;
  game = new GameState(seed, hour, inv);
  wrapLog();

  show($('setup'), false);
  show($('game'), true);
  show($('results'), false);

  const canvas = $('view') as unknown as HTMLCanvasElement;
  if (!scene) {
    scene = new ForestScene(canvas);
    window.addEventListener('resize', resize);
  }
  resize();
  scene.buildWorld(game.world);
  scene.setZoom(18);

  if (!mapUi) mapUi = new MapRenderer($('mapCanvas') as unknown as HTMLCanvasElement);
  mapOpen = false;
  compassOpen = false;
  show($('mapOverlay'), false);
  show($('compassOverlay'), false);
  show($('campOverlay'), false);
  show($('restMenu'), false);

  toast(game.logs[0]?.text || '');
  updateHUD();
  requestAnimationFrame(frame);
}

function resize() {
  if (!scene) return;
  const canvas = $('view');
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  scene.resize(w, h);
  updateDock();
}

let last = performance.now();
let started = false;

function frame(now: number) {
  if (!game || !scene) return;
  started = true;
  // Подтверждение ставит поход на паузу, как прежний confirm()
  if ($<HTMLDialogElement>('confirmDialog').open) {
    last = now;
    requestAnimationFrame(frame);
    return;
  }
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (performance.now() > lastToast) $('toast').classList.remove('show');

  // Sleep
  if (game.sleeping) {
    if (game.tickSleep(dt)) show($('sleepOverlay'), false);
    $('sleepClock').textContent = game.clock;
    $<HTMLProgressElement>('sleepProgress').value = game.sleepProgress;
  } else if (!mapOpen && !compassOpen && !campOpen && !game.done) {
    handleKeys(now);
    game.tickMovement(dt);
  }

  if (mapOpen && game.phone > 0) {
    if (game.drainPhoneMap(dt)) {
      closeMap();
      toast('Телефон сел. Карта закрыта.', 'warn');
    }
  }

  if (!mapOpen && !compassOpen && !campOpen && !game.sleeping && !game.done &&
      Math.hypot(game.x - game.rx, game.y - game.ry) > 0.02 &&
      (game.anim === 'walk' || game.anim === 'tired' || game.anim === 'splash')) {
    const t = getTile(game.world, game.x, game.y);
    const surface = t?.obj === 'dam' ? 'trail' : t?.kind === 'grass' && t.foot ? 'trail' : t?.kind ?? 'grass';
    audio.step(surface, game.running);
  }
  if (game.fartUntil > now && heardIndigestion !== game.fartUntil) {
    heardIndigestion = game.fartUntil;
    audio.effect('fart');
  }
  if (game.coughUntil > now && heardCough !== game.coughUntil) {
    heardCough = game.coughUntil;
    audio.effect('cough');
  }
  if (game.needAxeSfx) {
    audio.effect(game.needAxeSfx);
    game.needAxeSfx = null;
  }
  if (game.needKickSfx) {
    game.needKickSfx = false;
    audio.effect('kick');
  }
  if (game.needBurpSfx) {
    game.needBurpSfx = false;
    audio.effect('burp');
  }
  if (game.stats.cleared > lastClearedCount) {
    lastClearedCount = game.stats.cleared;
    const near = getTile(game.world, game.x, game.y);
    if (near) scene.refreshProp(near);
  }
  if (game.needDogBark) {
    game.needDogBark = false;
    audio.dogBark();
  }
  if (game.needBoarAttackSfx) {
    game.needBoarAttackSfx = false;
    audio.boarOink(0, true);
  } else if (!game.done) {
    let distance = 9;
    for (const boar of game.boars) {
      const d = Math.hypot(boar.x - game.rx, boar.y - game.ry);
      if (d < distance && game.inSight(boar.x, boar.y)) distance = d;
    }
    if (distance < 9) audio.boarOink(distance);
  }
  if (game.needBattleSfx) {
    const s = game.needBattleSfx;
    game.needBattleSfx = null;
    audio.battle(s.hitBoss, s.hitKolya);
  }

  // Стрелка курса под часами
  const compass = $('navCompass');
  const arrow = $('hudRouteArrow');
  if (game.plannedDest && !mapOpen && !campOpen) {
    const dx = game.plannedDest.x - game.rx;
    const dy = game.plannedDest.y - game.ry;
    const screenRight = dx - dy;
    const screenUp = -dx - dy;
    let screenAng = Math.atan2(screenRight, screenUp);
    if (game.sanityBroken) screenAng += game.sanityCourseBias;
    const yawDeg = ((scene?.camYaw ?? 0) * 180) / Math.PI;
    compass.classList.remove('hidden');
    arrow.style.transform = `rotate(${(screenAng * 180) / Math.PI - yawDeg}deg)`;
  } else {
    compass.classList.add('hidden');
  }

  game.tickPhoneLight(dt);
  game.tickWeather(dt);

  // Советы спутников / зомби под часами
  const tipEl = $('partyTip');
  const tip = game.nextPartyTip();
  if (tip) {
    setText('partyTip', tip);
    tipEl.classList.toggle('zombie', phrases.zombieTips.includes(tip));
    tipEl.classList.remove('hidden');
  } else {
    tipEl.classList.add('hidden');
  }

  audio.setEnvironment(game.darkness(), game.restFire);

  scene.update(game, dt, now);
  scene.render();
  flushFloatPops();
  updateMapScale();

  if (mapOpen && mapUi) {
    mapUi.resize();
    mapUi.draw(game);
    const info = $('mapInfo');
    info.textContent = game.plannedDest
      ? game.plannedPath.length
        ? `План: ${game.plannedPath.length} кл. · заряд ${Math.round(game.phone)}%`
        : `Точка · без маршрута · заряд ${Math.round(game.phone)}%`
      : `Заряд ${Math.round(game.phone)}%` + (game.routeError ? ` · ${game.routeError}` : '');
    const gpsEl = $('mapGps');
    gpsEl.textContent = game.gpsBad ? 'GPS: СБОЙ' : 'GPS: OK';
    gpsEl.classList.toggle('bad', game.gpsBad);
  }

  if (compassOpen) drawCompass();

  // Camp trigger (можно возвращаться после ухода)
  if (
    !game.campDismissed &&
    !campOpen &&
    !mapOpen &&
    !game.sleeping &&
    !game.restOpen
  ) {
    const { camp } = game.world.meta;
    if (Math.hypot(game.x - camp.x, game.y - camp.y) < 2.2) {
      campOpen = true;
      closePanels();
      keys.clear();
      game.campDone = false;
      if (game.bossHp != null && game.bossHp <= 0) game.bossHp = null;
      game.campTradeDone = false;
      show($('campOverlay'), true);
      game.beginCampEncounter();
      updateFightUI();
      $('fightLog').textContent = '«Это моё место, давай, уходи отсюда!»';
      round = 0;
    }
  }

  if (game.done && $('results').classList.contains('hidden')) showResults();

  updateHUD();
  requestAnimationFrame(frame);
}

function handleKeys(now: number) {
  if (!game || game.restOpen || game.sleeping || game.chopping) return;
  // Не копить шаги: ждём визуального догона и кулдаун
  if (!game.canAcceptStep()) return;
  if (now - lastMove < 155 / Math.max(0.35, game.speedMul())) return;
  let dx = 0;
  let dy = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp') || keys.has('KeyЦ')) dy = -1;
  if (keys.has('KeyS') || keys.has('ArrowDown') || keys.has('KeyЫ')) dy = 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft') || keys.has('KeyФ')) dx = -1;
  if (keys.has('KeyD') || keys.has('ArrowRight') || keys.has('KeyВ')) dx = 1;
  // Диагональ запрещаем — меньше «залипания» от одновременных клавиш
  if (dx && dy) {
    if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
    else dx = 0;
  }
  if (dx || dy) {
    if (game.path.length) {
      game.path = [];
      game.running = false;
    }
    game.followBudget = 0;
    if (game.tryMove(dx, dy, true)) lastMove = now;
  }
}

function openMap() {
  if (!game) return;
  if (game.phone <= 0) {
    toast('Телефон сел. Карта недоступна.', 'warn');
    return;
  }
  game.onMapOpen();
  mapOpen = true;
  compassOpen = false;
  show($('mapOverlay'), true);
  show($('compassOverlay'), false);
  mapUi?.resize();
}

function closeMap() {
  mapOpen = false;
  show($('mapOverlay'), false);
}

function openCompass() {
  if (!game?.inv.compass) {
    toast('Компаса нет.');
    return;
  }
  compassOpen = true;
  mapOpen = false;
  show($('compassOverlay'), true);
  show($('mapOverlay'), false);
}

function closeCompass() {
  compassOpen = false;
  show($('compassOverlay'), false);
}

/** Отлетающие цифры урона над Колей */
function flushFloatPops() {
  if (!game || !scene) return;
  const layer = $('floatLayer');
  const now = performance.now();
  // Убрать просроченные DOM-элементы
  layer.querySelectorAll('.float-num').forEach((el) => {
    const born = Number((el as HTMLElement).dataset.t0 || 0);
    if (now - born > 1300) el.remove();
  });
  while (game.floatPops.length) {
    const pop = game.floatPops.shift()!;
    const screen = scene.projectTile(pop.x, pop.y);
    if (!screen) continue;
    const el = document.createElement('div');
    el.className = 'float-num';
    el.textContent = pop.text;
    el.style.color = pop.color;
    el.style.left = `${screen.x}px`;
    el.style.top = `${screen.y}px`;
    el.dataset.t0 = String(pop.t0);
    layer.appendChild(el);
  }
}

/** Картографическая линейка: правый край фиксирован, рост влево от zoom */
function updateMapScale() {
  if (!scene) return;
  const canvas = $<HTMLCanvasElement>('mapScaleCanvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const view = $('view');
  const cssH = 28;
  const pad = 4;

  // Высота ортокамеры = zoom (world units); 1 клетка = CELL wu = cellMeters
  const viewH = Math.max(1, view.clientHeight);
  const metersPerPx = (scene.zoom * (balance.cellMeters / CELL)) / viewH;
  const candidates = [20, 25, 50, 100, 200, 250, 500, 1000, 2000];
  let meters = 100;
  let barPx = meters / metersPerPx;
  for (const c of candidates) {
    const px = c / metersPerPx;
    if (px >= 56 && px <= 132) {
      meters = c;
      barPx = px;
    }
  }
  if (barPx < 56 || barPx > 132) {
    const targetM = 100 * metersPerPx;
    meters = candidates.reduce((best, c) =>
      Math.abs(c - targetM) < Math.abs(best - targetM) ? c : best,
    );
    barPx = Math.min(140, Math.max(48, meters / metersPerPx));
  }

  const cssW = Math.ceil(barPx + pad * 2);
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  // Правый край линейки у правого края журнала; удлинение — влево
  const x1 = cssW - pad;
  const x0 = x1 - barPx;
  const y = 16;
  const segments = 4;
  const segW = barPx / segments;
  ctx.fillStyle = THEME.text;
  ctx.font = `600 12px ${THEME.fontNum}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  const label = meters >= 1000 ? `${(meters / 1000).toFixed(meters % 1000 ? 1 : 0)} км` : `${meters} м`;
  ctx.fillText(label, (x0 + x1) / 2, y - 4);

  for (let i = 0; i < segments; i++) {
    ctx.fillStyle = i % 2 === 0 ? THEME.text : THEME.bg;
    ctx.fillRect(x0 + i * segW, y, segW, 6);
  }
  ctx.strokeStyle = THEME.text;
  ctx.lineWidth = 1;
  ctx.strokeRect(x0, y, barPx, 6);
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x0, y + 9);
  ctx.moveTo(x1, y);
  ctx.lineTo(x1, y + 9);
  ctx.stroke();
}

function drawCompass() {
  if (!game || !scene) return;
  const broken = game.sanityBroken;
  show($('compassLegend'), !broken);
  show($('compassBrokenHint'), broken);
  if (broken) {
    const color = THEME.brass;
    const lengths = [98, 86, 74, 62, 50];
    drawDial(
      $<HTMLCanvasElement>('compassCanvas'),
      game.sanityCompassAngles.map((angle, i) => ({
        angle,
        length: lengths[i] ?? 60,
        color,
      })),
    );
    return;
  }
  const { goal, camp } = game.world.meta;
  const toCamp = bearing(scene.camera, camp.x - game.rx, camp.y - game.ry);
  const toGoal = bearing(scene.camera, goal.x - game.rx, goal.y - game.ry);
  drawDial($<HTMLCanvasElement>('compassCanvas'), [
    { angle: toGoal, length: 94, color: THEME.goal },
    { angle: toCamp, length: 65, color: THEME.camp },
  ]);
  $('campHour').textContent = clockDirection(toCamp);
  $('goalHour').textContent = clockDirection(toGoal);
}

function updateRestMenu() {
  if (!game) return;
  const box = $('restActions');
  const g = game;
  const btns: { id: string; ico: string; label: string; disabled?: boolean; title?: string }[] = [
    { id: 'snickers', ico: 'snickers', label: `Сникерс (${g.inv.snickers || 0})`, disabled: !g.inv.snickers },
    { id: 'nuts', ico: 'nuts', label: `Орехи (${g.inv.nuts || 0})`, disabled: !g.inv.nuts },
    { id: 'water', ico: 'water', label: `Вода (${g.inv.water || 0})`, disabled: !g.inv.water || g.water >= 99 },
    {
      id: 'stewCold',
      ico: 'stew',
      label: `Холодная тушёнка (${g.inv.stew || 0})`,
      disabled: !g.inv.stew,
    },
    {
      id: 'stewHot',
      ico: 'pot',
      label: `Горячая тушёнка`,
      disabled: !g.inv.stew || !g.inv.pot || (!g.restFire && !g.inv.stove),
      title: 'Нужны котелок и огонь',
    },
    {
      id: 'fire',
      ico: 'fire',
      label: g.restFire ? 'Костёр горит' : 'Развести костёр',
      disabled: g.restFire || !canMakeFire(g.inv, g.wet),
      title: 'Нужна турбозажигалка, сухие спички или горелка',
    },
    {
      id: 'mushroom',
      ico: 'mushroom',
      label: 'Грибы рядом',
      disabled: !g.nearObj('mushroom', 2),
    },
    { id: 'socks', ico: 'socks', label: 'Сменить носки', disabled: !g.inv.socks },
    {
      id: 'med',
      ico: 'med',
      label: g.injury > 0 ? `Аптечка (травма ${Math.round(g.injury)})` : 'Аптечка',
      disabled: !g.inv.med,
    },
  ];
  box.innerHTML = btns
    .map(
      (b) =>
        `<button type="button" class="btn" data-rest="${b.id}" ${b.disabled ? 'disabled' : ''} title="${b.title || ''}">${icon(b.ico)}<span>${b.label}</span></button>`,
    )
    .join('');
}

function flashPhoto() {
  const el = $('photoFlash');
  el.classList.add('on');
  setTimeout(() => el.classList.remove('on'), 90);
}

function updateFightUI() {
  if (!game) return;
  const g = game;
  const knife = selectedKnife(g.inv);
  const knifeName = knife ? ITEMS.find((i) => i.id === knife)?.name : 'кулаки';
  const kolyaBar = $('kolyaHpBar');
  const bossBar = $('bossHpBar');
  kolyaBar.style.width = `${clampPct(g.kolyaFightHp)}%`;
  bossBar.style.width = `${clampPct(g.bossHp ?? 100)}%`;
  $('kolyaHp').textContent = `${Math.ceil(g.kolyaFightHp)} / 100`;
  $('bossHp').textContent = `${Math.ceil(g.bossHp ?? 100)} / 100`;
  $('kolyaFightMeta').textContent = `Силы ${Math.round(g.stamina)}% · ${knifeName} (+${knifePower(g.inv)})`;
  $('bossMeta').textContent = g.campTradeDone ? 'Обмен завершён' : 'Обмен: 1 сникерс за припасы';
  $('campStage').textContent = g.campDone ? (g.bossHp === 0 ? 'Победа' : g.kolyaFightHp === 0 ? 'Поражение' : 'Разговор окончен')
    : round ? `Раунд ${round}` : 'Встреча';
  const trade = document.querySelector<HTMLButtonElement>('[data-camp="trade"]')!;
  trade.disabled = g.campTradeDone || !g.inv.snickers;
  trade.textContent = g.campTradeDone ? 'Обмен завершён' : g.inv.snickers ? 'Обменять сникерс' : 'Нет сникерсов';
  document.querySelector('[data-camp="fight"]')!.textContent = round ? 'Следующий раунд' : 'Вступить в бой';
  show($('campActions'), !g.campDone);
  show($('campContinue'), g.campDone);
}

function showResults() {
  if (!game) return;
  const g = game;
  const s = g.stats;
  const groups: [string, [string, string][]][] = [
    ['Маршрут', [
      ['Карта (seed)', String(g.world.meta.seed)],
      ['Время', `день ${g.day}, ${g.clock}`],
      ['Пройдено', `${s.km.toFixed(2)} км`],
      ['Шаги (~80 см)', String(s.steps)],
      ['Падения / застревания', `${s.falls} / ${s.stuck}`],
      ['Расчищено топориком', String(s.cleared)],
    ]],
    ['Питание', [
      ['Сожжено ккал', fmt(s.burn)],
      ['Сникерсы / грибы', `${s.snacks} / ${s.fungi}`],
      ['Горячие / холодные обеды', `${s.hotMeals} / ${s.coldMeals}`],
      ['Вода (бутылки)', String(s.waterDrunk)],
      ['Несварения', String(s.indigestion)],
      ['Тухлые банки', String(s.badCans)],
    ]],
    ['Наблюдения', [
      ['Фото / бобробаллы', `${s.photos} / ${s.points}`],
      ['Фото погрызов', String(s.gnawPhotos)],
      ['Бобров встречено', String(s.beaversSeen)],
      ['Кабаны', String(s.boarCount)],
      ['Ругань', String(s.swears)],
    ]],
    ['Отряд и быт', [
      ['Спутники потеряны / найдены', `${s.lossCount} / ${s.reunions}`],
      ['Зомби в группе', String(s.zombieJoined)],
      ['Припасы от спутников', String(s.sharedTotal)],
      ['Ночёвки / привалы', `${s.sleepCount} / ${s.restCount}`],
      ['Зарядки телефона', String(s.chargeCount)],
    ]],
  ];
  $('resultsTable').innerHTML = groups
    .map(
      ([title, rows]) =>
        `<section><h3>${title}</h3><dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></section>`,
    )
    .join('');
  $('finishLine').textContent = `Человек в Гарсингах · «${phrases.final}»`;
  const achBox = $('resultsAchievements');
  const unlocked = [...g.unlockedAchievements];
  achBox.innerHTML = unlocked.length
    ? unlocked
        .map((id) => {
          const a = achievementById(id);
          return `<span class="chip">${icon(ACHIEVEMENT_ICONS[id])}${a.title}</span>`;
        })
        .join('')
    : '';
  closePanels();
  show($('results'), true);
}

function act(name: string) {
  if (!game || game.done || game.sleeping || campOpen) return;
  audio.unlock();
  switch (name) {
    case 'photo': {
      if (game.phone <= 0) {
        toast('Телефон сел — фото нельзя.', 'warn');
        break;
      }
      const art = game.takePhoto();
      audio.effect('photo');
      flashPhoto();
      if (art && scene) {
        const kp = tileToWorld(game.rx, game.ry);
        scene.flyPhotoToKolya(art, kp);
        scene.refreshProp(art);
      }
      break;
    }
    case 'chop':
      if (game.restOpen) toast('Сначала встаньте с привала.');
      else game.chopAhead();
      break;
    case 'interact': {
      const before = game.nearObj('mushroom', 2.5);
      const kind = game.interact();
      if ((kind === 'mushroom' || (before && !before.obj)) && before && scene) {
        scene.refreshProp(before);
      }
      break;
    }
    case 'mushroom': {
      const tile = game.eatMushroom();
      if (tile && scene) scene.refreshProp(tile);
      break;
    }
    case 'eat':
      game.eatOnMove();
      break;
    case 'drink':
      game.drink();
      break;
    case 'rest':
      if (game.startRest()) {
        if (game.restFire) audio.effect('ignite');
        show($('restMenu'), true);
        updateRestMenu();
      }
      break;
    case 'rope': {
      const bush = game.nearObj('bush', 1.2);
      if (game.useRope() && bush && !bush.obj && scene) scene.refreshProp(bush);
      break;
    }
    case 'med':
      game.useMedkit();
      break;
    case 'camp':
      if (game.restOpen) {
        game.endRest();
        show($('restMenu'), false);
      }
      if (game.startSleep()) {
        keys.clear();
        show($('sleepOverlay'), true);
        show($('sleepFire'), game.restFire);
        $('sleepClock').textContent = game.clock;
        $<HTMLProgressElement>('sleepProgress').value = 0;
        if (game.restFire) audio.effect('ignite');
      }
      break;
    case 'share':
      game.shareSupplies();
      break;
    case 'inv':
      showInv();
      break;
    case 'map':
      if (mapOpen) closeMap();
      else openMap();
      break;
    case 'charge':
      game.chargePhone();
      break;
    case 'torch':
      game.toggleTorch();
      break;
    case 'call':
      game.callOut();
      break;
    case 'compass':
      if (compassOpen) closeCompass();
      else openCompass();
      break;
    case 'achievements':
      openAchievements();
      break;
    case 'settings':
      show($('settingsOverlay'), true);
      break;
    case 'restart':
      keys.clear();
      void askRestart().then((ok) => {
        if (ok) location.reload();
      });
      break;
  }
  updateHUD();
}

function showInv() {
  if (!game) return;
  const inv = game.inv;
  $('invTotal').innerHTML = `<span>Масса: <b class="num">${game.weight.toFixed(2)} кг</b></span><span>Припасы: <b class="num">${fmt(packCalories(inv))} ккал</b></span>`;
  $('invList').innerHTML = ITEMS.filter((i) => inv[i.id])
    .map(
      (i) => `<div class="item-card" data-id="${i.id}">
        <span class="item-ico">${icon(i.id)}</span>
        <span class="desc"><b>${i.name}</b><small>${i.desc}</small></span>
        <span class="amount">× ${inv[i.id]}<br />${(inv[i.id] * i.w).toFixed(2)} кг</span>
        <button type="button" class="btn discard" data-discard="${i.id}" aria-label="Выкинуть: ${i.name}">${icon('trash')}<span class="lbl">Выкинуть</span></button>
      </div>`,
    )
    .join('');
  show($('invOverlay'), true);
}

// Events
hydrateIcons();
createSetupUI(startGame);

$('setupSettings').onclick = () => show($('settingsOverlay'), true);
$('hudToggle').onclick = () => {
  const on = !$('fieldUi').classList.contains('open');
  closePanels();
  setPanel('hud', on);
};
$('toolMoreBtn').onclick = () => {
  const on = !$('toolbar').classList.contains('more-open');
  closePanels();
  setPanel('more', on);
};
window.matchMedia(COMPACT_QUERY).addEventListener('change', closePanels);

// Клик мимо окна закрывает его. Встречу в лагере, сон и итоги так закрыть нельзя
for (const [id, close] of [
  ['mapOverlay', closeMap],
  ['compassOverlay', closeCompass],
  ['invOverlay', () => show($('invOverlay'), false)],
  ['settingsOverlay', () => show($('settingsOverlay'), false)],
  ['achievementsOverlay', () => show($('achievementsOverlay'), false)],
] as const) {
  $(id).addEventListener('click', (e) => {
    if (e.target === e.currentTarget) close();
  });
}

document.querySelector('.toolbar')!.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button[data-act]') as HTMLButtonElement | null;
  if (!btn) return;
  closePanels();
  act(btn.dataset.act!);
});

$('restStand').onclick = () => {
  game?.endRest();
  show($('restMenu'), false);
};

$('restActions').addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button[data-rest]') as HTMLButtonElement | null;
  if (!btn || !game) return;
  const id = btn.dataset.rest!;
  if (id === 'snickers' || id === 'nuts') {
    if (id === 'snickers' && game.inv.snickers) {
      game.inv.snickers--;
      game.energy = Math.min(1600, game.energy + 245);
      game.stats.snacks++;
      game.log('Сникерс. +245 ккал.');
      game.afterSnack();
    } else if (id === 'nuts' && game.inv.nuts) {
      game.inv.nuts--;
      game.energy = Math.min(1600, game.energy + 600);
      game.stats.snacks++;
      game.log('Орехи. +600 ккал.');
      game.afterSnack();
    }
  } else if (id === 'water') game.drink();
  else if (id === 'stewCold') game.eatStew(false);
  else if (id === 'stewHot') game.eatStew(true);
  else if (id === 'fire') {
    if (game.lightFire()) audio.effect('ignite');
  } else if (id === 'mushroom') {
    const tile = game.eatMushroom();
    if (tile && scene) scene.refreshProp(tile);
  } else if (id === 'socks') game.changeSocks();
  else if (id === 'med') game.useMedkit();
  updateRestMenu();
  updateHUD();
});

$('mapClose').onclick = closeMap;
$('mapZoomIn').onclick = () => mapUi?.zoomBy(1.35);
$('mapZoomOut').onclick = () => mapUi?.zoomBy(1 / 1.35);
$('mapClear').onclick = () => game?.clearPlan();
$('mapCharge').onclick = () => game?.chargePhone();
$('compassClose').onclick = closeCompass;
$('camLeft').onclick = () => scene?.rotateCam(-Math.PI / 8);
$('camRight').onclick = () => scene?.rotateCam(Math.PI / 8);
$('camReset').onclick = () => scene?.resetCam();
$('invClose').onclick = () => show($('invOverlay'), false);
$('invList').addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button[data-discard]') as HTMLButtonElement | null;
  if (!btn || !game) return;
  game.discardItem(btn.dataset.discard!);
  showInv();
  updateHUD();
});
$('settingsClose').onclick = () => show($('settingsOverlay'), false);
$('achievementsClose').onclick = () => show($('achievementsOverlay'), false);
$('newGameBtn').onclick = () => location.reload();

$('campActions').addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button[data-camp]') as HTMLButtonElement | null;
  if (!btn || !game || game.campDone) return;
  const choice = btn.dataset.camp!;
  const before = game.logs[0];
  const boss = game.bossHp ?? 100;
  const kolya = game.kolyaFightHp;
  game.resolveCamp(choice);
  if (choice === 'fight') {
    round++;
    const hitBoss = (game.bossHp ?? 100) < boss;
    const hitKolya = game.kolyaFightHp < kolya;
    for (const fighter of [hitBoss && 'fighterBoss', hitKolya && 'fighterKolya']) {
      if (fighter) $(fighter).animate(
        [{ transform: 'translateX(-5px)', filter: 'brightness(1.5)' }, { transform: 'translateX(4px)' }, { transform: 'none' }],
        { duration: 240, delay: fighter === 'fighterKolya' ? 220 : 60 },
      );
    }
  }
  const count = game.logs.indexOf(before);
  if (count > 0) $('fightLog').textContent = game.logs.slice(0, count).reverse().map(l => l.text).join(' ');
  updateFightUI();
  updateHUD();
});

$('campContinue').onclick = () => {
  campOpen = false;
  game?.dismissCamp();
  show($('campOverlay'), false);
};

$('mapCanvas').addEventListener('click', (e) => {
  // Сдвиг и щипок карты не должны ставить точку маршрута
  if (!game || !mapUi || e.detail === 0 || mapUi.gestured) return;
  const cell = mapUi.cellAt(e.clientX, e.clientY, game);
  if (!cell) return;
  const t = getTile(game.world, cell.x, cell.y);
  if (!t) return;
  game.planRoute(cell.x, cell.y);
  if (!game.plannedPath.length) toast('Точка поставлена. Маршрута нет — идите по стрелке.');
});

window.addEventListener('keydown', (e) => {
  if ($<HTMLDialogElement>('confirmDialog').open) return;
  if (e.key === 'Escape') {
    show($('settingsOverlay'), false);
    show($('achievementsOverlay'), false);
  }
  if (!game || game.sleeping || campOpen) return;
  keys.add(e.code);
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === 'escape') {
    closePanels();
    closeMap();
    closeCompass();
    show($('invOverlay'), false);
    if (game.restOpen) {
      game.endRest();
      show($('restMenu'), false);
    }
    e.preventDefault();
  }
  if (e.code === 'KeyX' && !mapOpen && !compassOpen) act('chop');
  if (k === 'm' || k === 'ь') {
    if (mapOpen) closeMap();
    else openMap();
    e.preventDefault();
  }
  if (k === 'k' || k === 'л') {
    if (compassOpen) closeCompass();
    else openCompass();
    e.preventDefault();
  }
  if (k === 't' || k === 'е') act('torch');
  if (k === 'c' || k === 'с') act('call');
  if (k === 'v' || k === 'м') act('rope');
  if (k === 'g' || k === 'п') act('eat');
  if (k === 'h' || k === 'р') act('drink');
  if (k === 'f' || k === 'а') act('photo');
  if (k === 'e' || k === 'у') act('interact');
  if (k === '[' || e.code === 'BracketLeft') scene?.rotateCam(-Math.PI / 8);
  if (k === ']' || e.code === 'BracketRight') scene?.rotateCam(Math.PI / 8);
  if (k === 'r' || k === 'к' || e.code === 'Space') {
    act('rest');
    e.preventDefault();
  }
  if (k === 'b' || k === 'и') act('camp');
  if (k === 'i' || k === 'ш') act('inv');
  if (k === '+' || k === '=') scene?.setZoom((scene as ForestScene & { targetZoom: number }).targetZoom - 2);
  if (k === '-') scene?.setZoom((scene as ForestScene & { targetZoom: number }).targetZoom + 2);
});

window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

$('view').addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (!scene) return;
    const s = scene as ForestScene & { targetZoom: number };
    scene.setZoom(s.targetZoom + (e.deltaY > 0 ? 1.5 : -1.5));
  },
  { passive: false },
);

// Click-to-move on terrain; double-click = бег; повторный клик = стоп
const pinching = attachPinch($('view'), (ratio) => {
  if (scene) scene.setZoom(scene.targetZoom / ratio);
});
let tap: { id: number; x: number; y: number } | null = null;

$('view').addEventListener('pointerdown', (e) => {
  if (closePanels()) return;
  if (e.pointerType !== 'touch') walkTo(e);
  else tap = pinching() ? null : { id: e.pointerId, x: e.clientX, y: e.clientY };
});
$('view').addEventListener('pointerup', (e) => {
  if (!tap || tap.id !== e.pointerId) return;
  const moved = Math.hypot(e.clientX - tap.x, e.clientY - tap.y);
  tap = null;
  if (moved < 14 && !pinching()) walkTo(e);
});
$('view').addEventListener('pointercancel', () => {
  tap = null;
});

function walkTo(e: PointerEvent) {
  if (!game || !scene || mapOpen || compassOpen || game.restOpen || game.done || game.sleeping || game.chopping) return;
  const canvas = $('view') as unknown as HTMLCanvasElement;
  const rect = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1,
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, scene.camera);
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(plane, hit)) return;
  const CELL = 1.4;
  const tx = Math.round(hit.x / CELL);
  const ty = Math.round(hit.z / CELL);
  if (!game.inSight(tx, ty) && !game.path.length) {
    toast('Клетка вне видимости.');
    return;
  }
  const now = performance.now();
  const isDouble =
    now - lastClickAt < 350 && Math.abs(tx - lastClickTile.x) <= 1 && Math.abs(ty - lastClickTile.y) <= 1;
  lastClickAt = now;
  lastClickTile = { x: tx, y: ty };
  game.setTarget(tx, ty, isDouble || e.detail >= 2);
}

$('volVoice').oninput = (e) => audio.setVolumes({ voice: Number((e.target as HTMLInputElement).value) });
$('volSfx').oninput = (e) => audio.setVolumes({ sfx: Number((e.target as HTMLInputElement).value) });
$('volAmb').oninput = (e) => audio.setVolumes({ amb: Number((e.target as HTMLInputElement).value) });
$('muteAll').onchange = (e) => audio.setMuted((e.target as HTMLInputElement).checked);
$('uiScale').oninput = (e) => {
  document.documentElement.style.setProperty('--ui-scale', (e.target as HTMLInputElement).value);
};

function syncSettingsOutputs() {
  document.querySelectorAll<HTMLOutputElement>('#settingsOverlay output').forEach((out) => {
    out.value = Math.round(Number($<HTMLInputElement>(out.htmlFor.value).value) * 100) + '%';
  });
}
$('settingsOverlay').addEventListener('input', syncSettingsOutputs);

// Persist settings
try {
  const raw = localStorage.getItem('pohod-settings');
  if (raw) {
    const s = JSON.parse(raw);
    for (const [key, id] of [['voice', 'volVoice'], ['sfx', 'volSfx'], ['amb', 'volAmb']] as const) {
      if (typeof s[key] !== 'number' || !Number.isFinite(s[key])) continue;
      const value = Math.min(1, Math.max(0, s[key]));
      ($<HTMLInputElement>(id)).value = String(value);
      audio.setVolumes({ [key]: value });
    }
    if (s.muted === true) {
      $<HTMLInputElement>('muteAll').checked = true;
      audio.setMuted(true);
    }
    if (s.uiScale) {
      ($('uiScale') as HTMLInputElement).value = s.uiScale;
      document.documentElement.style.setProperty('--ui-scale', s.uiScale);
    }
  }
} catch {
  /* ignore */
}

syncSettingsOutputs();

window.addEventListener('beforeunload', () => {
  localStorage.setItem(
    'pohod-settings',
    JSON.stringify({ ...audio.volumes, muted: audio.muted, uiScale: ($('uiScale') as HTMLInputElement).value }),
  );
});

void started;
void pendingSeed;
