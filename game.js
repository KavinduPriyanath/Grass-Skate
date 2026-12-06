"use strict";

const byId = (id) => document.getElementById(id);
const game = byId("game");
const canvas = byId("field");
let ctx = canvas.getContext("2d");
const results = byId("results");
const joystick = byId("joystick");
const stick = byId("stick");
const saveKey = "grass-skate-v1";
const columns = 31;
const cellSize = 1.15;
const edge = 13.8;
const cutterReach = 2.85;
const launchEdge = 2 * cellSize;
const launchDrop = 1.6;
const pushSpeed = 7.8;
const landingDistance = launchEdge + pushSpeed * Math.sqrt(2 * launchDrop / 12);
const upgrades = [
  { key: "vehicle", title: "Vehicle", detail: "Bigger tank", base: 65 },
  { key: "blade", title: "Blade", detail: "Cut & last longer", base: 55 },
  { key: "income", title: "Income", detail: "Earn more", base: 75 },
];

function readSave() {
  try {
    return JSON.parse(localStorage.getItem(saveKey)) || {};
  } catch {
    return {};
  }
}

const saved = readSave();
if (saved.levels?.fuel && !saved.levels.blade) {
  saved.levels.blade = saved.levels.vehicle;
  saved.levels.vehicle = saved.levels.fuel;
}
const tier = key => Math.floor((profile.levels[key] - 1) / 5);
const rigNames = ["Pedal mower", "Motor trike", "Field tractor", "Harvest master"];
const profile = {
  coins: Number.isFinite(saved.coins) ? Math.max(0, saved.coins) : 0,
  best: Number.isFinite(saved.best) ? Math.max(0, saved.best) : 0,
  levels: Object.fromEntries(upgrades.map(({ key }) => [
    key, Number.isInteger(saved.levels?.[key]) ? Math.min(16, Math.max(1, saved.levels[key])) : 1,
  ])),
  sound: saved.sound === true,
};

function save() {
  try {
    localStorage.setItem(saveKey, JSON.stringify(profile));
  } catch {
    // Progress remains available in memory when browser storage is unavailable.
  }
}

const pedals = new Set();
const smoke = [];
let powered = false;
let tapped = false;
const keys = new Set();
const particles = [];
const cut = new Map();
const run = { x: 0, z: 0, fuel: 0, capacity: 0, tilt: 0, speed: 0, blade: 0, bladeMax: 1 };
let mode = "home";
let width = 450;
let height = 820;
let garageTop = 0;
let heroBottom = 0;
let cameraX = 0;
let cameraZ = 0;
let cameraElevation = 6;
let pointer = null;
let touchSteer = 0;
let elapsed = 0;
let lastFrame = 0;
let milestoneTimer;
let audio;
let motor;
let motorGain;
let lastDisplayed = "";

const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
const rand = (a, b) => {
  let hash = Math.imul(a + 8231, 374761393) + Math.imul(b + 379, 668265263);
  hash = Math.imul(hash ^ hash >>> 13, 1274126177);
  return ((hash ^ hash >>> 16) >>> 0) / 4294967296;
};
const coinIcon = '<svg aria-hidden="true"><use href="#coin"/></svg>';

function refreshWallet() {
  byId("coins").textContent = profile.coins.toLocaleString();
  byId("best").textContent = profile.best.toLocaleString() + " m";
}

function refreshShop() {
  refreshWallet();
  byId("rigName").textContent = rigNames[tier("vehicle")];
  const active = document.activeElement?.dataset.upgrade;
  byId("upgrades").replaceChildren(...upgrades.map(({ key, title, detail, base }) => {
    const level = profile.levels[key];
    const price = Math.round(base * 1.47 ** (level - 1));
    const maxed = level >= 16;
    const button = document.createElement("button");
    button.className = "upgrade";
    button.dataset.upgrade = key;
    button.type = "button";
    button.disabled = maxed || price > profile.coins;
    const count = level - 1;
    const filled = maxed ? 5 : count % 5;
    button.innerHTML = '<span class="card-head">' + title + '<b>' + count + '</b></span>'
      + '<span class="art"><canvas width="240" height="120"></canvas><small>' + detail + '</small></span>'
      + '<span class="steps">' + Array.from({length:5}, (_, i) => '<i class="' + (i < filled ? "lit" : "") + '"></i>').join("") + '</span>'
      + '<span class="price">' + (maxed ? "MAX" : coinIcon + price.toLocaleString()) + '</span>';
    drawCard(button.querySelector("canvas"), key);
    button.setAttribute("aria-label", title + ", " + count + " upgrades, " + (maxed ? "maximum" : filled + " of 5, " + detail + " for " + price + " coins"));
    button.addEventListener("click", () => {
      if (profile.coins < price || profile.levels[key] !== level || maxed) return;
      profile.coins -= price;
      profile.levels[key]++;
      save();
      refreshShop();
      const card = byId("upgrades").querySelector('[data-upgrade="' + key + '"]');
      if (level % 5 === 0) {
        card.classList.add("milestone");
        byId("rigName").textContent = key === "blade" ? (tier(key)+1) + " cutters unlocked!" :
          key === "vehicle" ? rigNames[tier(key)] + " unlocked!" : "Income upgraded!";
        clearTimeout(milestoneTimer);
        milestoneTimer = setTimeout(() => byId("rigName").textContent = rigNames[tier("vehicle")], 1800);
      }
      chime(540, 780);
    });
    return button;
  }));
  if (active) {
    const replacement = byId("upgrades").querySelector('[data-upgrade="' + active + '"]');
    if (replacement && !replacement.disabled) replacement.focus();
    else byId("start").focus();
  }
}

function refreshSound() {
  const button = byId("soundToggle");
  button.setAttribute("aria-pressed", profile.sound);
  button.setAttribute("aria-label", profile.sound ? "Turn sound off" : "Turn sound on");
  button.querySelector("use").setAttribute("href", profile.sound ? "#sound" : "#mute");
}

function enableAudio() {
  if (!profile.sound || !window.AudioContext) return;
  if (!audio) {
    audio = new AudioContext();
    motor = audio.createOscillator();
    motorGain = audio.createGain();
    const filter = audio.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 145;
    motor.type = "sawtooth";
    motor.frequency.value = 46;
    motorGain.gain.value = 0;
    motor.connect(filter).connect(motorGain).connect(audio.destination);
    motor.start();
  }
  if (audio.state === "suspended") audio.resume().catch(() => {});
}

function chime(first, last) {
  if (!profile.sound || !audio) return;
  const oscillator = audio.createOscillator();
  const volume = audio.createGain();
  const now = audio.currentTime;
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(first, now);
  oscillator.frequency.exponentialRampToValueAtTime(last, now + .19);
  volume.gain.setValueAtTime(.075, now);
  volume.gain.exponentialRampToValueAtTime(.001, now + .24);
  oscillator.connect(volume).connect(audio.destination);
  oscillator.start(now);
  oscillator.stop(now + .25);
}

function syncMotor() {
  if (!audio) return;
  const active = profile.sound && mode === "run" && !document.hidden;
  motorGain.gain.setTargetAtTime(active && powered ? .036 : 0, audio.currentTime, .045);
  if (active) motor.frequency.setTargetAtTime(33 + run.speed * 1.65, audio.currentTime, .065);
}

function setMode(next) {
  mode = next;
  game.dataset.mode = next;
  syncMotor();
}

function start() {
  if (mode !== "home") return;
  const capacity = 1.35 + (profile.levels.vehicle - 1) * 2;
  Object.assign(run, { x: 0, z: 0, fuel: capacity, capacity, tilt: 0, speed: 0 });
  cut.clear();
  run.bladeMax = (32 + (profile.levels.blade - 1) * 5) * (tier("blade") + 1);
  run.blade = run.bladeMax;
  cameraX = 0;
  cameraZ = 0;
  particles.length = 0;
  resetStick();
  lastDisplayed = "";
  pedals.clear();
  tapped = false;
  smoke.length = 0;
  powered = false;
  enableAudio();
  setMode("run");
  refreshHud();
}

function finish() {
  const distance = Math.floor(run.z);
  const coins = Math.max(1, Math.floor(distance * 1.38 * (1 + (profile.levels.income - 1) * .28)));
  const record = distance > profile.best;
  profile.best = Math.max(profile.best, distance);
  profile.coins += coins;
  save();
  refreshWallet();
  resetStick();
  setMode("result");
  byId("resultTag").textContent = record ? "NEW PERSONAL BEST" : "TANK EMPTY";
  byId("resultDistance").textContent = distance.toLocaleString() + " m";
  byId("resultCoins").textContent = "+" + coins.toLocaleString();
  results.showModal();
  chime(410, 620);
}

function goHome() {
  if (mode !== "result") return;
  results.close();
  keys.clear();
  pedals.clear();
  tapped = false;
  cameraX = 0;
  cameraZ = 0;
  particles.length = 0;
  setMode("home");
  refreshShop();
  resize();
  byId("start").focus();
}

function refreshHud() {
  const distance = Math.floor(run.z);
  const percent = Math.ceil(run.fuel / run.capacity * 100);
  const section = run.z % 82;
  const terrain = section < 8 ? (run.z < 8 ? "Start" : "Plateau") : section < 30 ? "Downhill"
    : riverRow(Math.floor(run.z / cellSize)) ? (inWater() ? "Stuck · Fuel draining" : "Bridge") : section < 50 ? "Meadow" : section < 70 ? "Uphill" : "Plateau";
  const range = Math.max(82, profile.best * 1.1, run.z * 1.1);
  const current = 100 * run.z / range;
  const best = 100 * profile.best / range;
  byId("routeFill").style.height = current + "%";
  byId("currentMark").style.bottom = current + "%";
  byId("bestMark").style.bottom = best + "%";
  const separation = Math.abs(current - best) * canvas.clientHeight * .0044;
  const shift = Math.max(0, 30 - separation) * (current >= best ? 1 : -1);
  byId("bestMark").style.setProperty("--shift", shift + "px");
  const hint = run.z === 0 && run.speed === 0 ? "Tap or press Space to launch" :
    run.z < landingDistance ? "Off the ledge" : inWater() ? "Steer " + (run.x < bridgeCenter(run.z) ? "right" : "left") + " to the bridge" :
    run.fuel === 0 ? "Empty tank · Coasting" : powered ? "" :
    run.speed > 0 ? "Coasting" : "Hold stick, screen or Space to drive";
  const bladePercent = Math.ceil(run.blade / run.bladeMax * 100);
  const display = [distance, percent, bladePercent, terrain, hint].join(":");
  if (lastDisplayed === display) return;
  lastDisplayed = display;
  byId("bestMark").textContent = "Best " + profile.best + " m";
  byId("currentMark").textContent = distance + " m";
  byId("grade").textContent = terrain;
  byId("driveHint").textContent = hint;
  byId("distance").textContent = distance;
  byId("fuelPercent").textContent = percent + "%";
  byId("fuelMeter").setAttribute("aria-valuenow", percent);
  byId("fuelBar").style.width = percent + "%";
  byId("fuelBar").classList.toggle("low", percent <= 24);
  byId("bladePercent").textContent = bladePercent ? bladePercent + "%" : "Broken";
  byId("bladeBar").style.width = bladePercent + "%";
  byId("bladeMeter").setAttribute("aria-valuenow", bladePercent);
}

function moveStick(event) {
  const bounds = joystick.getBoundingClientRect();
  const x = event.clientX - bounds.left - bounds.width / 2;
  const y = event.clientY - bounds.top - bounds.height / 2;
  const radius = bounds.width * .33;
  const scale = Math.min(1, radius / (Math.hypot(x, y) || 1));
  touchSteer = clamp(x * scale / radius, -1, 1);
  stick.style.setProperty("--stick-x", x * scale + "px");
  stick.style.setProperty("--stick-y", y * scale + "px");
}

function resetStick() {
  if (pointer !== null && joystick.hasPointerCapture(pointer)) joystick.releasePointerCapture(pointer);
  pointer = null;
  touchSteer = 0;
  stick.style.setProperty("--stick-x", "0px");
  stick.style.setProperty("--stick-y", "0px");
}

window.addEventListener("storage", event => {
  if (event.key === saveKey && event.newValue === null) {
    setMode("home");
    location.reload();
  }
});

const resetDialog = byId("resetDialog");
byId("clearData").addEventListener("click", () => resetDialog.showModal());
byId("confirmReset").addEventListener("click", () => {
  if (mode !== "home" || !resetDialog.open) return;
  try {
    localStorage.removeItem(saveKey);
  } catch {
    // Storage can be blocked even when the game runs in memory.
  }
  clearTimeout(milestoneTimer);
  profile.coins = 0;
  profile.best = 0;
  cut.clear();
  for (const { key } of upgrades) profile.levels[key] = 1;
  save();
  resetDialog.close();
  refreshShop();
  byId("start").focus();
});

byId("start").addEventListener("click", start);
byId("back").addEventListener("click", goHome);
results.addEventListener("cancel", (event) => {
  event.preventDefault();
  goHome();
});
byId("soundToggle").addEventListener("click", () => {
  profile.sound = !profile.sound;
  enableAudio();
  refreshSound();
  syncMotor();
  save();
});
joystick.addEventListener("pointerdown", (event) => {
  if (mode !== "run" || pointer !== null || event.button !== 0) return;
  pointer = event.pointerId;
  tapped = true;
  joystick.setPointerCapture(pointer);
  moveStick(event);
});
joystick.addEventListener("pointermove", (event) => {
  if (event.pointerId === pointer) moveStick(event);
});
for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
  joystick.addEventListener(name, (event) => {
    if (event.pointerId === pointer) resetStick();
  });
}
canvas.addEventListener("pointerdown", event => {
  if (mode !== "run" || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  pedals.add(event.pointerId);
  tapped = true;
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  canvas.addEventListener(type, event => pedals.delete(event.pointerId));
}
canvas.addEventListener("contextmenu", event => event.preventDefault());
const steerKeys = ["Space", "KeyW", "ArrowUp", "KeyA", "KeyD", "ArrowLeft", "ArrowRight"];
window.addEventListener("keydown", (event) => {
  if (!event.repeat && steerKeys.includes(event.code) && mode === "run") {
    event.preventDefault();
    keys.add(event.code);
  }
});
window.addEventListener("keyup", (event) => keys.delete(event.code));
window.addEventListener("blur", () => {
  keys.clear();
  pedals.clear();
  tapped = false;
  resetStick();
});
document.addEventListener("visibilitychange", () => {
  lastFrame = 0;
  if (document.hidden) {
    keys.clear();
    pedals.clear();
    tapped = false;
    resetStick();
    if (mode === "run") save();
  }
  syncMotor();
});

const columnX = (col) => (col - (columns - 1) / 2) * cellSize;
const cellCol = (x) => clamp(Math.round(x / cellSize + (columns - 1) / 2), 0, columns - 1);

function naturalGrass(col, row) {
  const z = row * cellSize;
  const x = columnX(col);
  if (z < 8 || riverRow(row)) return 0;
  const patch = Math.sin(z * .125 + x * .21) * .8 + Math.sin(x * .32 - z * .079) * .67;
  const cross = Math.cos((z - 19) * .119 + Math.sin(x * .23) * .64);
  return z >= 12 && (cross > .71 || patch > .69 && z > 21) ? 2 : 1;
}

function grass(col, row) {
  return ((cut.get(row) || 0) & (1 << col)) ? 0 : naturalGrass(col, row);
}

function mow(row, center, halfWidth) {
  let mask = cut.get(row) || 0;
  for (let col = cellCol(center - halfWidth); col <= cellCol(center + halfWidth) && run.blade > 0; col++) {
    const bit = 1 << col;
    const kind = naturalGrass(col, row);
    if ((mask & bit) || !kind) continue;
    mask |= bit;
    run.blade = Math.max(0, run.blade - (kind === 2 ? 2 : 1));
    const count = particles.length > 110 ? 1 : 4;
    for (let i = 0; i < count; i++) {
      particles.push({
        x: columnX(col), z: row * cellSize, y: .12, kind,
        vx: (Math.random() - .5) * 5, vz: -Math.random() * 3,
        vy: 1.7 + Math.random() * 3.2, life: .4 + Math.random() * .35,
        spin: Math.random() * 8,
      });
    }
  }
  if (mask) cut.set(row, mask);
}

// A shared height profile drives the road, wheel contact and gravity.
// Each ridge ends level with the next launch shelf.
function elevation(z) {
  if (z < launchEdge) return 6 + launchDrop;
  const t = Math.max(0, z) % 82;
  if (t < 8 || t >= 70) return 6;
  if (t < 30) return 3 + 3 * Math.cos(Math.PI * (t - 8) / 22);
  if (t < 50) return 0;
  return 3 - 3 * Math.cos(Math.PI * (t - 50) / 20);
}

function grade(z) {
  return (elevation(z + .01) - elevation(z - .01)) / .02;
}

const bridgeHalf = 2.5;
function bridgeCenter(z) {
  return Math.floor(z / 82) % 2 ? -3.5 : 3.5;
}

// Align the banks to grass rows so rendering and collision share an edge.
function riverRow(row) {
  const t = row * cellSize % 82;
  return t >= 36 && t < 46;
}

function inWater() {
  return riverRow(Math.floor(run.z / cellSize)) &&
    Math.abs(run.x - bridgeCenter(run.z)) > bridgeHalf;
}

function update(dt) {
  const throttle = pointer !== null || tapped || pedals.size || keys.has("Space") || keys.has("KeyW") || keys.has("ArrowUp");
  if (run.z === 0 && run.speed === 0 && !throttle) return;

  const left = keys.has("KeyA") || keys.has("ArrowLeft");
  const right = keys.has("KeyD") || keys.has("ArrowRight");
  const steering = clamp(Number(right) - Number(left) + touchSteer, -1, 1);
  const power = profile.levels.blade - 1;
  const previousX = run.x;
  const launching = run.z < landingDistance;
  run.tilt += (steering - run.tilt) * Math.min(1, dt * 10);
  const lateral = inWater() ? 3.8 : Math.min(run.speed * .83, 6.1 + tier("vehicle") * .4);
  run.x = clamp(run.x + run.tilt * lateral * dt, -edge, edge);
  const stuck = inWater();
  if (stuck) run.speed = 0;
  const cutter = cutterReach;
  const halfWidth = (tier("blade") + 1) * .76;
  const firstRow = Math.floor((run.z + cutter - .48) / cellSize);
  const lastRow = Math.floor((run.z + cutter + .35) / cellSize);
  let resistance = 0;
  for (let col = cellCol(run.x - halfWidth); col <= cellCol(run.x + halfWidth); col++) {
    resistance = Math.max(resistance, grass(col, lastRow), grass(col, lastRow + 1));
  }
  const driving = Boolean(throttle && !launching && !stuck && run.fuel > 0);
  if (driving && !powered) {
    for (const side of tier("vehicle") ? [-1, 1] : []) {
      for (let i = 0; i < 4; i++) {
        smoke.push({ x: run.x + side * .98, z: run.z - .37, age: -i * .065 });
      }
    }
  }
  if (dt > 0) tapped = false;
  powered = driving;
  for (let i = smoke.length - 1; i >= 0; i--) {
    smoke[i].age += dt;
    if (smoke[i].age > .78) smoke.splice(i, 1);
  }
  const slope = grade(run.z);
  const wornOut = run.blade === 0 && resistance > 0;
  const cruise = wornOut ? (resistance === 2 ? 1.6 : 2.6) : [10, 7.6, 4.9][resistance] + power * [0, .15, .29][resistance] + tier("vehicle") * .65;
  const burn = [1, 1.12, Math.max(1.19, 1.55 - power * .033)][resistance];
  const motorTime = driving ? Math.min(dt, run.fuel / burn) : 0;
  run.fuel = Math.max(0, run.fuel - (stuck ? dt * Math.max(1.8, run.capacity / 8) : motorTime * burn));
  if (run.fuel < .000001) run.fuel = 0;
  const drag = (wornOut ? 4 : [1, 1.45, 2.05][resistance]) + run.speed * .14;
  const oldSpeed = run.speed;
  run.speed = launching ? pushSpeed : Math.max(0, oldSpeed + (cruise - oldSpeed) * 2.4 * motorTime
    - drag * (dt - motorTime) - slope * 12 * dt);
  run.z += (oldSpeed + run.speed) * .5 * dt;
  if (inWater()) run.speed = 0;
  const endRow = Math.floor((run.z + cutter + .35) / cellSize);
  for (let row = firstRow; row <= endRow && !launching && run.speed > 0 && run.blade > 0; row++) {
    mow(row, (previousX + run.x) / 2, halfWidth);
  }
  cameraX += (run.x - cameraX) * Math.min(1, dt * 5);
  cameraZ = run.z;
  for (let i = particles.length - 1; i >= 0; i--) {
    const particle = particles[i];
    particle.life -= dt;
    particle.x += particle.vx * dt;
    particle.z += particle.vz * dt;
    particle.y += particle.vy * dt;
    particle.vy -= dt * 11;
    particle.spin += dt * 9;
    if (particle.life <= 0 || particle.y < 0) particles.splice(i, 1);
  }
  refreshHud();
  if (!launching && run.fuel === 0 && run.speed === 0) finish();
}

function resize() {
  const bounds = canvas.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  width = 450;
  height = width * bounds.height / Math.max(1, bounds.width);
  if (mode === "home") garageTop = height - document.querySelector(".garage").offsetHeight * width / bounds.width;
  if (mode === "home") heroBottom = (document.querySelector(".hero").getBoundingClientRect().bottom - bounds.top) * width / bounds.width;
  canvas.width = Math.round(bounds.width * dpr);
  canvas.height = Math.round(bounds.height * dpr);
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
}

function project(x, z, y = 0) {
  const depth = z - cameraZ;
  const scale = 23 / (23 + depth);
  return {
    x: width / 2 + (x - cameraX) * 23 * scale,
    y: height * .19 + (height * ((mode === "home" ? .27 : .44) - (elevation(z) - cameraElevation) * .023) - y * 23) * scale,
    scale,
  };
}

function polygon(points, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function ellipse(x, y, rx, ry, color, rotation = 0) {
  if (rx <= 0 || ry <= 0) return;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function ridge(y, amplitude, color, seed) {
  const points = [{ x: -20, y: height * .59 }];
  for (let i = -2; i < 18; i++) {
    const x = i * 37 - cameraX * seed * .25;
    const swell = Math.sin(i * .66 + seed) * amplitude * .42;
    points.push({ x, y: y - swell - rand(i, seed) * amplitude });
  }
  points.push({ x: width + 40, y: height * .59 });
  polygon(points, color);
}

function landscape() {
  let gradient = ctx.createLinearGradient(0, 0, 0, height * .39);
  gradient.addColorStop(0, "#299bf4");
  gradient.addColorStop(.56, "#72dcff");
  gradient.addColorStop(1, "#fff4bb");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height * .53);
  const sunX = 353 - cameraX * .65;
  const sunY = height * .164;
  ellipse(sunX, sunY, 47, 47, "#fbf5bc22");
  ellipse(sunX, sunY, 34, 34, "#fff6b7");
  for (let i = 0; i < 7; i++) {
    const x = (i * 81 + 22 - elapsed * 1.15 % 75 + 540) % 540 - 48;
    const y = height * (.071 + .029 * rand(i, 22));
    ellipse(x, y, 19 + rand(i, 39) * 30, 3.5, "#f3f5ce7d", -.1);
  }
  ridge(height * .226, height * .093, "#969dde", 3);
  ridge(height * .239, height * .082, "#668fc4", 6);
  ridge(height * .252, height * .061, "#388985", 11);
  ridge(height * .266, height * .041, "#48a976", 18);
  gradient = ctx.createLinearGradient(0, height * .317, 0, height);
  gradient.addColorStop(0, "#8cb25f");
  gradient.addColorStop(.48, "#7b9c48");
  gradient.addColorStop(1, "#4b713b");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, height * .258, width, height);
}

const blades = [[], [], []];
for (let kind = 1; kind <= 2; kind++) {
  for (let variant = 0; variant < 8; variant++) {
    const sprite = document.createElement("canvas");
    sprite.width = 74;
    sprite.height = 92;
    const brush = sprite.getContext("2d");
    const palette = kind === 1
      ? ["#087449", "#169447", "#45ae37", "#72db42", "#a4ef4a", "#d7ff75"]
      : ["#bc6822", "#e19516", "#edab21", "#ffcc26", "#ffdf41", "#fff39a"];
    for (let blade = 0; blade < 19; blade++) {
      const x = 6 + rand(blade, variant * 11 + 1) * 61;
      const y = 80 + rand(blade, variant * 11 + 2) * 10;
      const length = 26 + rand(blade, variant * 11 + 3) * (kind === 1 ? 43 : 58);
      const lean = (rand(blade, variant * 11 + 4) - .5) * 34;
      const size = 2 + rand(blade, variant * 11 + 5) * 6;
      const color = brush.createLinearGradient(0, y, 0, y - length);
      color.addColorStop(0, palette[blade % 3]);
      color.addColorStop(1, palette[3 + blade % 3]);
      brush.fillStyle = color;
      brush.beginPath();
      brush.moveTo(x - size / 2, y);
      brush.quadraticCurveTo(x + lean * .25, y - length * .55, x + lean, y - length);
      brush.quadraticCurveTo(x + lean * .75 + size, y - length * .42, x + size / 2, y);
      brush.fill();
      if (kind === 2 && blade % 3 === 0) {
        brush.fillStyle = palette[5];
        brush.beginPath();
        brush.ellipse(x + lean, y - length + 4, 2.5, 7, lean * .027, 0, Math.PI * 2);
        brush.fill();
      }
    }
    blades[kind].push(sprite);
  }
}

function drawGround(last, first) {
  for (let row = last; row >= first; row--) {
    const z = row * cellSize;
    const middle = project(cameraX, z);
    const cliffEdge = row === 1;
    const far = project(cameraX, z + cellSize, cliffEdge ? launchDrop : 0);
    if (cliffEdge) {
      const base = project(cameraX, launchEdge);
      ctx.fillStyle = "#96603e";
      ctx.fillRect(0, far.y, width, base.y - far.y);
      ctx.fillStyle = "#c28a59";
      ctx.fillRect(0, far.y, width, 4);
    }
    ctx.fillStyle = grade(z) > 0 ? "#54af46" : "#81cb44";
    ctx.fillRect(0, Math.min(middle.y, far.y), width, Math.abs(middle.y - far.y) + 1);
    if (z < 8) {
      ctx.fillStyle = "#e8bd78";
      ctx.fillRect(0, far.y, width, middle.y - far.y + 1);
      continue;
    }
    const offset = (width / 2 + 30) / (23 * middle.scale);
    for (let col = cellCol(cameraX - offset); col <= cellCol(cameraX + offset); col++) {
      const kind = grass(col, row);
      const x = columnX(col);
      const noise = rand(col, row);
      if (!kind) {
        const natural = naturalGrass(col, row);
        const shades = natural === 2 ? ["#d2be59", "#dec962", "#d5c05a"]
          : natural === 1 ? ["#83c957", "#79c24a", "#84cc56"] : ["#7eca4b", "#79c446", "#83cf50"];
        const half = cellSize * .505;
        polygon([
          project(x - half, z - .03), project(x + half, z - .03),
          project(x + half, z + cellSize + .035), project(x - half, z + cellSize + .035),
        ], shades[Math.floor(noise * shades.length)]);
      }
      const point = project(x + (noise - .5) * .75, z + .56);
      if (middle.scale > .22) {
        ellipse(point.x, point.y, (2 + noise * 5) * point.scale, 1.15 * point.scale,
          noise > .5 ? "#c2c57745" : "#3a612d45", -.16);
        if (!kind && noise > .56) {
          ellipse(point.x - 5 * point.scale, point.y + 3 * point.scale, 2.2 * point.scale,
            .85 * point.scale, "#eddd8057", -.45);
        }
      }
    }
  }
}

function drawFence(row) {
  const z = row * cellSize;
  for (const side of [-1, 1]) {
    const x = side * (edge + .55);
    const rail = level => polygon([
      project(x, z, level), project(x, z + cellSize + .035, level),
      project(x, z + cellSize + .035, level + .13), project(x, z, level + .13),
    ], "#a46a3d");
    rail(.43);
    rail(.83);
    if (row % 3 === 0) {
      polygon([
        project(x-.12,z), project(x+.12,z), project(x+.12,z,1.18), project(x-.12,z,1.18),
      ], "#e5af72", "#674734");
    }
  }
}

function drawRiver(row) {
  const z = row * cellSize;
  const center = bridgeCenter(z);
  function strip(left, right, start, end, color, h = 0) {
    polygon([project(left,start,h),project(right,start,h),
      project(right,end,h),project(left,end,h)],color);
  }
  const end = z + cellSize + .035;
  const bank = !riverRow(row-1) || !riverRow(row+1);
  strip(-100,100,z,end,bank ? "#5ae4d8" : "#1bb5df");
  if (bank) {
    const edgeZ = riverRow(row-1) ? end-.18 : z;
    strip(-100,100,edgeZ,edgeZ+.18,"#d1fff0");
  }
  for (let i=-12;i<=12;i++) {
    const x = i*3 + rand(i,row)*2 + Math.sin(elapsed*1.8+row)*.58;
    const p = project(x,z+.56);
    ellipse(p.x,p.y,(6+rand(row,i)*12)*p.scale,1.4*p.scale,"#bcffffaa");
  }
  const left = center-bridgeHalf, right = center+bridgeHalf;
  strip(left-.22,right+.22,z,end,"#70402b");
  strip(left,right,z+.06,end,row%2 ? "#efaf59" : "#ffd080");
  strip(left,right,z+.07,z+.14,"#ffe7a6");
  for (const x of [left,right]) {
    strip(x-.09,x+.09,z,end,"#a35f31",.27);
    if (bank || row%3===0) {
      const p = project(x,z+.5);
      ctx.fillStyle="#824525";
      ctx.fillRect(p.x-3*p.scale,p.y-17*p.scale,6*p.scale,17*p.scale);
      ellipse(p.x,p.y-17*p.scale,4*p.scale,2*p.scale,"#fff2af");
    }
  }
}

function bridgeBeacon() {
  const valley = Math.floor(cameraZ/82)*82;
  const distance = valley+36-cameraZ;
  if (mode !== "run" || distance < 2 || distance > 36) return;
  const p = project(bridgeCenter(valley),valley+37,1.9);
  const x = clamp(p.x,32,width-32);
  ctx.fillStyle="#173959";
  ctx.beginPath();
  ctx.roundRect(x-30,p.y-29,60,21,7);
  ctx.fill();
  polygon([{x:x-7,y:p.y-9},{x:x+7,y:p.y-9},{x,y:p.y}],"#173959");
  ctx.font="bold 12px sans-serif";
  ctx.textAlign="center";
  ctx.fillStyle="#fff19a";
  ctx.fillText("BRIDGE",x,p.y-14);
}

function windmill(row) {
  const z = row * cellSize;
  if (z < 0 || z % 82 < 71 || z % 82 >= 71 + cellSize) return;
  const side = Math.floor(z / 82) % 2 ? 1 : -1;
  const p = project(side * 18, z);
  ctx.save();
  ctx.translate(p.x,p.y);
  ctx.scale(p.scale,p.scale);
  polygon([{x:-52,y:0},{x:52,y:0},{x:32,y:-147},{x:-32,y:-147}],"#fff0bc");
  polygon([{x:-44,y:-142},{x:44,y:-142},{x:0,y:-190}],"#d64530");
  ctx.fillStyle="#844537";
  ctx.fillRect(-13,-41,26,41);
  ctx.translate(0,-133);
  ctx.rotate(elapsed*.48);
  for(let i=0;i<4;i++){
    ctx.rotate(Math.PI/2);
    ctx.fillStyle="#694738";
    ctx.fillRect(-4,-110,8,110);
    ctx.fillStyle="#fff9dc";
    ctx.fillRect(3,-108,20,77);
    ctx.fillStyle="#ed6540";
    ctx.fillRect(3,-108,20,14);
  }
  ellipse(0,0,11,11,"#ffad28");
  ctx.restore();
}

function drawGrassRow(row) {
  if (row * cellSize < 8 || riverRow(row)) return;
  const z = row * cellSize + .53;
  const scale = project(cameraX, z).scale;
  const offset = (width / 2 + 45 * scale) / (23 * scale);
  const stride = Math.max(1, Math.floor(.43 / scale));
  const start = Math.floor(((cameraX - offset) / cellSize + 15) / stride) * stride;
  for (let col = start; col <= (cameraX + offset) / cellSize + 15; col += stride) {
    const outside = col < 0 || col >= columns;
    const kind = outside ? 1 : grass(col, row);
    if (!kind) continue;
    const r = rand(col, row);
    const point = project(columnX(col) + (r - .5) * .31, z + (r - .5) * .46);
    const sprite = blades[kind][Math.floor(r * 8)];
    const w = (36 + 7 * r) * point.scale * stride;
    const verge = z % 82 > 29 && z % 82 < 48;
    const flattened = mode !== "home" && run.blade === 0 &&
      Math.abs(point.x - project(run.x, z).x) < 21 * point.scale &&
      z > run.z - 1.1 && z < run.z + 1.65;
    const h = (kind === 2 ? 56 + 14*r : 40 + 12*r) * point.scale * (flattened ? .18 : verge ? .48 : 1);
    const breeze = Math.sin(elapsed * 2 + z * .31 + col * .7) * point.scale * 1.9;
    ctx.drawImage(sprite, point.x - w / 2 + breeze, point.y - h * .96, w, h);
    if (outside && r > .974) {
      const tree = scale * (70 + rand(row, col) * 95);
      ctx.fillStyle = "#754132";
      ctx.fillRect(point.x - tree * .035, point.y - tree * .6, tree * .07, tree * .6);
      for (let tier = 0; tier < 3; tier++) {
        const y = point.y - tree * (.26 + tier * .2);
        const half = tree * (.28 - tier * .058);
        polygon([{x:point.x-half,y}, {x:point.x,y:y-tree*.46}, {x:point.x+half,y}],
          ["#106453", "#128569", "#38af75"][tier]);
      }
    }
    if (scale > .28 && r > .82) {
      const y = point.y - h * .71;
      for (const side of [-1, 1]) {
        ellipse(point.x + side * 5 * scale, y + 12 * scale, 8 * scale, 3 * scale, "#258e59", -side * .7);
      }
      const color = ["#ff6691", "#fffbe9", "#a988ff", "#ff8942"][Math.floor(rand(row, col) * 4)];
      for (let petal = 0; petal < 5; petal++) {
        const angle = petal * Math.PI * .4;
        ellipse(point.x + Math.cos(angle) * 3.6 * scale, y + Math.sin(angle) * 3.6 * scale,
          3 * scale, 3 * scale, color);
      }
      ellipse(point.x, y, 2.6 * scale, 2.6 * scale, "#ffdf49");
    }
  }
}

function disc(x,y,r,flat) {
  const upgrades = profile.levels.blade - 1;
  const teeth = 4 + upgrades * 2;
  const metal = ctx.createLinearGradient(x-r,y-r,x+r,y+r);
  for (const [stop,color] of [[0,"#809bb1"],[.34,"white"],[.51,"#b6cfdd"],[.72,"white"],[1,"#7896af"]]) metal.addColorStop(stop,color);
  const points = [];
  for (let i=0;i<teeth*3;i++) {
    const angle = i*Math.PI*2/(teeth*3) + elapsed*(mode==="run" ? 13 : .9);
    const radius = r * (i%3===0 ? (teeth<10 ? .42 : .81) : i%3===1 ? 1 : .91);
    points.push({x:x+Math.cos(angle)*radius,y:y+Math.sin(angle)*radius*flat});
  }
  polygon(points.map(point => ({ x: point.x, y: point.y + r * .11 })), "#243950");
  ctx.save();
  ctx.lineWidth = Math.max(1.5, r * .075);
  polygon(points, metal, "#263d55");
  ctx.restore();
  ellipse(x, y, r * .31, r * .31 * flat, "#45657d");
  ellipse(x, y - 1, r * .21, r * .21 * flat, "#ffca42");
  ellipse(x - r * .055, y - r * .08, r * .075, r * .05, "#fff4ac");
}

function drawRig(front, rider = true) {
  const stage = tier("vehicle");
  const cutters = tier("blade")+1;
  const yaw = front ? .58 : run.tilt*.27;
  const direction = front ? 1 : -1;
  const point = ([x,z,h]) => ({
    x:24*(x*Math.cos(yaw)+z*Math.sin(yaw)),
    y:direction*(front ? 10 : Math.min(17,height*.018))*(z*Math.cos(yaw)-x*Math.sin(yaw))
      - 23*(h+(front ? 0 : (run.z < landingDistance ? 0 : grade(run.z)) * z))
  });
  function rod(a,b,size,color) {
    const p=point(a), q=point(b);
    ctx.beginPath();
    ctx.moveTo(p.x,p.y);
    ctx.lineTo(q.x,q.y);
    ctx.lineCap="round";
    ctx.strokeStyle=color;
    ctx.lineWidth=size;
    ctx.stroke();
    ctx.lineWidth=1;
  }
  function ball(a,w,h,color) {
    const p=point(a);
    ellipse(p.x,p.y,w,h,color);
  }
  function block(w,back,nose,low,high,colors) {
    const end=front?nose:back;
    const side=direction*yaw>0?-w:w;
    const face=(pts,color)=>polygon(pts.map(point),color);
    face([[side,back,low],[side,nose,low],[side,nose,high],[side,back,high]],colors[0]);
    face([[-w,end,low],[w,end,low],[w,end,high],[-w,end,high]],colors[1]);
    face([[-w,back,high],[w,back,high],[w,nose,high],[-w,nose,high]],colors[2]);
  }
  const red=stage===3?["#aa5015","#ff9220","#ffe567"]:["#a91f30","#ed3836","#ff7450"];
  const steel=["#273650","#425977","#a3c4cf"];
  const seat=[.36,1.02,1.48,1.69][stage];
  const wheel=(x,z,r)=>{
    const p=point([x,z,r/24]);
    ellipse(p.x,p.y,r*.76,r,"#19233a");
    ellipse(p.x-2,p.y,r*.57,r*.92,"#354052");
    ellipse(p.x-3,p.y,r*.32,r*.57,"#ffe9a4");
    ellipse(p.x-3,p.y,r*.16,r*.32,"#63758a");
  };
  function deck() {
    if (!front && run.blade === 0) return;
    const spacing = 1.78;
    for (let i = cutters - 1; i >= 0; i--) {
      const offset = (i - (cutters - 1) / 2) * spacing;
      const hub = [offset, cutterReach, .22];
      rod([offset * .3, 1.28, .34], hub, 4.4, "#263d55");
      rod([offset * .3, 1.28, .34], hub, 2.5, cutters === 1 ? "#c3d8e5" : red[2]);
    }
    for (let i = cutters - 1; i >= 0; i--) {
      const offset = (i - (cutters - 1) / 2) * spacing;
      const center = point([offset, cutterReach, .22]);
      disc(center.x, center.y, 21, front ? .58 : .68);
    }
  }
  ellipse(1,3,stage?43:31,17,"#18363366");
  if(!front) deck();
  if(!stage) {
    rod([0,-1,.26],[0,1,.26],5,red[0]);
    rod([0,-1,.31],[0,1,.31],3,red[2]);
    wheel(0,-1,6);
    wheel(0,1,6);
  } else {
    const track=stage===1 ? .88:1.13;
    const rear=stage===1?13:18;
    wheel(track,-.94,rear);
    block(track,-1.35,stage===1 ? .45:1.34,.34,seat-.19,red);
    block(.73,-1.32,-.66,seat-.19,seat+.36,red);
    ball([0,-1,seat+.39],4,2,"#28394e");
    wheel(-track,-.94,rear);
    if(stage===1) {
      block(.42,-.1,.63,.4,.87,steel);
      wheel(0,1,10);
    } else {
      wheel(track,1,13);
      wheel(-track,1,13);
    }
    for(const side of [-1,1]) {
      rod([side*.98,-.37,.7],[side*.98,-.37,1.9],3.6,"#596d86");
      ball([side*.98,-.37,1.9],2.4,1.4,"#19243a");
    }
  }
  function cage() {
    for(const side of [-1,1]) rod([side*.88,-.78,seat],[side*.88,-.78,seat+1.96],3.8,"#fff0bf");
    rod([-.88,-.78,seat+1.96],[.88,-.78,seat+1.96],4,"#fff0bf");
  }
  function hood() {
    block(.77,.43,1.47,.66,seat+.24,red);
    if(front){
      block(.45,1.47,1.49,.76,seat,steel);
      for(let i=0;i<4;i++) rod([-.38,1.5,.83+i*.15],[.38,1.5,.83+i*.15],1.4,"#192943");
      for(const side of [-1,1]) ball([side*.59,1.49,seat],3.5,3.6,"#fff8a3");
    }
  }
  if(stage>=2) front?cage():hood();
  ball([0,-.36,seat],11,3,"#223049");
  rod([0,.93,.32],[0,.54,seat+.62],3,"#c5dbe0");
  rod([-.46,.54,seat+.62],[.46,.54,seat+.62],3.4,"#24364b");
  if(rider) {
    const skin="#ffb472";
    for(const side of [1,-1]) {
      const step=stage?0:Math.sin(run.z*2.4)*side*.16*(front?0:1);
      const knee=[side*.55,.24+step,seat+(stage ? .04:.28)];
      const boot=[side*(stage ? .57:.85),.55+step,stage?seat-.52:.16];
      rod([side*.18,-.36,seat+.12],knee,9,"#214678");
      rod(knee,boot,8,"#3569a6");
      ball(boot,6,4.6,"#703b24");
      ball([boot[0],boot[1]+.08,boot[2]+.05],5.3,3.5,"#ac6333");
    }
    ball([0,-.3,seat+.54],10.7,12,"#ff7827");
    ball([0,-.28,seat+.31],8.6,8.5,"#28558b");
    for(const side of [1,-1]) {
      rod([side*.22,-.27,seat+.92],[side*.19,-.26,seat+.37],2.6,"#3267a1");
      const elbow=[side*.5,.04,seat+.62];
      rod([side*.34,-.27,seat+.82],elbow,6.7,"#ef5920");
      rod(elbow,[side*.43,.54,seat+.62],4.8,skin);
    }
    const head=point([0,-.23,seat+1.29]);
    ctx.save();
    ctx.translate(head.x,head.y);
    ellipse(0,0,10,11,"#573221");
    if(front) {
      ellipse(2,1,8.9,10,skin);
      ellipse(-7,2,2.5,3,skin);
      for(const x of [1,7]) {
        ellipse(x,0,1.7,2.3,"white");
        ellipse(x+.4,0,1,1.65,"#252438");
      }
      ellipse(4,5,3.3,2.1,"#842f32");
      ellipse(4,4.4,2.8,.85,"white");
    }
    ellipse(0,-9,11,6.6,"#16854a");
    ellipse(-2,-9,8,5,"#37bd57");
    ellipse(front?6:0,-5,11,2.3,"#116438",-.09);
    if(front) ellipse(4,-9,1.7,2.6,"#efffac",.55);
    ctx.restore();
  }
  if(stage>=2) front?hood():cage();
  if(stage===3) block(1.08,-1,.36,seat+1.96,seat+2.12,red);
  if(front) deck();
}

function drawCard(icon,key) {
  const fieldContext=ctx;
  ctx=icon.getContext("2d");
  ctx.translate(120,60);
  if(key==="vehicle") {
    const scale=tier(key)>=2 ? .84 : tier(key) ? 1.24 : 1.65;
    ctx.scale(scale,scale);
    ctx.translate(-12,tier(key)>=2?18:-11);
    drawRig(true,false);
  } else if(key==="blade") {
    disc(0,0,54,.92);
  } else {
    for(const [x,n] of [[-31,6],[28,4]]) {
      for(let i=0;i<n;i++){
        ellipse(x,35-i*13,38,16,"#bc5904");
        ellipse(x,29-i*13,38,16,"#ffae0a");
        ellipse(x,23-i*13,38,14,"#fff385");
        ellipse(x,23-i*13,29,10,"#ffc328");
      }
    }
  }
  ctx=fieldContext;
}

function drawMower() {
  const home=mode==="home";
  ctx.save();
  if(home){
    const gap=garageTop-heroBottom;
    const zoom=Math.min(2.95,gap/(125+tier("vehicle")*12+tier("blade")*4), tier("blade")>=2?1.85:2.7);
    ctx.translate(width/2-12*zoom,heroBottom+gap*.56+(12+tier("vehicle")*7-tier("blade")*2)*zoom);
    ctx.scale(zoom,zoom);
  } else {
    const flightTime = Math.max(0, run.z - launchEdge) / pushSpeed;
    const lift = run.z < launchEdge ? 0 : Math.max(0, launchDrop - 6 * flightTime ** 2);
    const p = project(run.x, run.z, lift);
    ctx.translate(p.x, p.y);
  }
  drawRig(home);
  ctx.restore();
  for(const puff of smoke){
    if(home || puff.age<0) continue;
    const p=project(puff.x,puff.z,1.9+puff.age*2.6);
    ellipse(p.x,p.y,3+puff.age*12,3+puff.age*10,"rgba(239,245,255,"+(.78-puff.age)+")");
  }
}

function drawParticles() {
  for (const particle of particles) {
    if (particle.z < cameraZ - 8) continue;
    const point = project(particle.x, particle.z, particle.y);
    ctx.globalAlpha = Math.min(1, particle.life * 3);
    ellipse(point.x, point.y, 3.1 * point.scale, 1.35 * point.scale,
      particle.kind === 1 ? "#cbe779" : "#ffdc72", particle.spin);
  }
  ctx.globalAlpha = 1;
}

function draw() {
  cameraElevation = elevation(cameraZ);
  landscape();
  const last = Math.floor((cameraZ + 116) / cellSize);
  const first = Math.floor((cameraZ - 17) / cellSize);

  let mowerDrawn = false;
  for (let row = last; row >= first; row--) {
    if (riverRow(row)) drawRiver(row);
    else drawGround(row, row);
    windmill(row);
    if (mode !== "home" && !mowerDrawn && row * cellSize < cameraZ - 2.4) {
      drawMower();
      drawParticles();
      mowerDrawn = true;
    }
    drawGrassRow(row);
    drawFence(row);
  }
  bridgeBeacon();
  if (mode === "home") {
    drawMower();
  }
}

function frame(time) {
  const dt = lastFrame ? Math.min(.045, (time - lastFrame) / 1000) : 0;
  lastFrame = time;
  if (!document.hidden) {
    elapsed += dt;
    if (mode === "run") {
      update(dt);
      syncMotor();
    }
    draw();
  }
  requestAnimationFrame(frame);
}

refreshShop();
refreshSound();
resize();
new ResizeObserver(resize).observe(canvas);
requestAnimationFrame(frame);


