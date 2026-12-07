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
const stationDistance = 151;
const trainParts = [
  { id: "lamp", name: "Headlamp", label: "Lamp", distance: 48, x: 3.45 },
  { id: "wheel", name: "Drive wheel", label: "Wheel", distance: 66, x: -8.05 },
  { id: "rod", name: "Connecting rod", label: "Rod", distance: 91, x: 4.6 },
  { id: "whistle", name: "Whistle", label: "Whistle", distance: 111, x: -3.45 },
  { id: "boiler", name: "Boiler", label: "Boiler", distance: 148, x: 3.45 },
];
const partsByRow = new Map(trainParts.map(part => [Math.round(part.distance / cellSize), part]));
const orchard = [
  { distance: 13.8, col: 15, fruit: "apple" },
  { distance: 19.55, col: 18, fruit: "orange" },
  { distance: 24.15, col: 12, fruit: "apple" },
  { distance: 29.9, col: 20, fruit: "orange" },
  { distance: 54.05, col: 17, fruit: "apple" },
  { distance: 65.55, col: 11, fruit: "orange" },
];
const edge = 13.8;
const cutterReach = 2.85;
const launchEdge = 2 * cellSize;
const launchDrop = 1.6;
const pushSpeed = 7.8;
const landingDistance = launchEdge + pushSpeed * Math.sqrt(2 * launchDrop / 12);
const upgrades = [
  { key: "vehicle", title: "Vehicle", detail: "Bigger tank", base: 65 },
  { key: "blade", title: "Blade", detail: "Cut faster", base: 55 },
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
const rigNames = ["Wooden sled", "Motor trolley", "Field trolley", "Harvest trolley"];
const profile = {
  coins: Number.isFinite(saved.coins) ? Math.max(0, saved.coins) : 0,
  best: Number.isFinite(saved.best) ? Math.max(0, saved.best) : 0,
  levels: Object.fromEntries(upgrades.map(({ key }) => [
    key, Number.isInteger(saved.levels?.[key]) ? Math.min(16, Math.max(1, saved.levels[key])) : 1,
  ])),
  sound: saved.sound === true,
};
const savedPlants = data => Array.isArray(data.cutPlants)
  ? data.cutPlants.filter(id => typeof id === "string" && /^\d+:\d+$/.test(id)) : [];
const cutPlants = new Set(savedPlants(saved));

const savedTrain = data => Array.isArray(data.trainParts)
  ? trainParts.filter(part => data.trainParts.includes(part.id)).map(part => part.id) : [];
const installedParts = new Set(savedTrain(saved));
let trainCalled = Boolean(saved.trainCalled && installedParts.size === trainParts.length);
let trainArrival = null;
let foundThisRun = [];
let noticeUntil = 0;

function save() {
  try {
    const previous = readSave();
    for (const id of savedPlants(previous)) cutPlants.add(id);
    for (const id of savedTrain(previous)) installedParts.add(id);
    trainCalled ||= Boolean(previous.trainCalled && installedParts.size === trainParts.length);
    localStorage.setItem(saveKey, JSON.stringify({
      ...profile, cutPlants: [...cutPlants], trainParts: [...installedParts], trainCalled,
    }));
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
const run = { x: 0, z: 0, fuel: 0, capacity: 0, tilt: 0, speed: 0, cutterAngle: 0 };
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

function refreshRailway() {
  const next = trainParts.find(part => !installedParts.has(part.id));
  byId("railCount").textContent = installedParts.size + " / " + trainParts.length + " parts";
  byId("railParts").replaceChildren(...trainParts.map(part => {
    const item = document.createElement("li");
    const installed = installedParts.has(part.id);
    item.textContent = part.label;
    item.classList.toggle("installed", installed);
    item.setAttribute("aria-label", part.name + (installed ? " installed" : " missing"));
    return item;
  }));
  byId("railHint").textContent = trainCalled ? "The orchard train is running." :
    next ? "Next: " + next.name + " near " + next.distance + " m" : "Locomotive ready for its first fruit delivery.";
  byId("callTrain").hidden = Boolean(next || trainCalled);
}

function refreshShop() {
  refreshRailway();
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
  Object.assign(run, { x: 0, z: 0, fuel: capacity, capacity, tilt: 0, speed: 0, cutterAngle: 0 });
  cut.clear();
  foundThisRun = [];
  noticeUntil = 0;
  byId("partNotice").textContent = "";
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
  byId("resultNote").textContent = foundThisRun.length
    ? "Installed: " + foundThisRun.join(", ") + "."
    : "Grass regrows. Cut fruit plants stay cut.";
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
  const display = [distance, percent, terrain, hint].join(":");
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
  cutPlants.clear();
  installedParts.clear();
  trainCalled = false;
  trainArrival = null;
  for (const { key } of upgrades) profile.levels[key] = 1;
  save();
  resetDialog.close();
  refreshShop();
  byId("start").focus();
});

byId("callTrain").addEventListener("click", () => {
  if (mode !== "home" || trainCalled || installedParts.size !== trainParts.length) return;
  trainCalled = true;
  trainArrival = elapsed;
  save();
  refreshRailway();
  resize();
  byId("start").focus();
  chime(330, 660);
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

function fruitPlantAt(row) {
  const section = Math.floor(row * cellSize / 82);
  if (section < 0) return null;
  const plant = orchard.find(entry => Math.round((section * 82 + entry.distance) / cellSize) === row);
  if (!plant) return null;
  const col = section % 2 ? columns - 1 - plant.col : plant.col;
  return { id: section + ":" + plant.col, col, fruit: plant.fruit };
}

function mow(row, center, halfWidth) {
  const left = cellCol(center - halfWidth);
  const right = cellCol(center + halfWidth);
  const part = partsByRow.get(row);
  if (part && !installedParts.has(part.id) && cellCol(part.x) >= left && cellCol(part.x) <= right) {
    installedParts.add(part.id);
    foundThisRun.push(part.name);
    byId("partNotice").textContent = part.name + " recovered";
    noticeUntil = elapsed + 3.5;
    chime(570, 930);
    save();
  }
  const plant = fruitPlantAt(row);
  if (plant && plant.col >= left && plant.col <= right && !cutPlants.has(plant.id)) {
    cutPlants.add(plant.id);
    for (let i = 0; i < 5; i++) {
      particles.push({
        x: columnX(plant.col), z: row * cellSize, y: 1.15, kind: 1,
        color: plant.fruit === "apple" ? "#ff5259" : "#ffaf34",
        vx: (i - 2) * .85, vz: -.7, vy: 2.4, life: .9, spin: i,
      });
    }
    save();
  }
  let mask = cut.get(row) || 0;
  for (let col = left; col <= right; col++) {
    const bit = 1 << col;
    const kind = naturalGrass(col, row);
    if ((mask & bit) || !kind) continue;
    mask |= bit;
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
    if (tier("vehicle")) {
      for (let i = 0; i < 4; i++) {
        smoke.push({ x: run.x, z: run.z - .75, age: -i * .065 });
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
  const cruise = [10, 7.6, 4.9][resistance] + power * [0, .15, .29][resistance] + tier("vehicle") * .65;
  const burn = [1, 1.12, Math.max(1.19, 1.55 - power * .033)][resistance];
  const motorTime = driving ? Math.min(dt, run.fuel / burn) : 0;
  run.fuel = Math.max(0, run.fuel - (stuck ? dt * Math.max(1.8, run.capacity / 8) : motorTime * burn));
  if (run.fuel < .000001) run.fuel = 0;
  const drag = [1, 1.45, 2.05][resistance] + run.speed * .14;
  const oldSpeed = run.speed;
  run.speed = launching ? pushSpeed : Math.max(0, oldSpeed + (cruise - oldSpeed) * 2.4 * motorTime
    - drag * (dt - motorTime) - slope * 12 * dt);
  const travel = (oldSpeed + run.speed) * .5 * dt;
  run.z += travel;
  if (inWater()) run.speed = 0;
  const cuttersPowered = !launching && !inWater() && run.fuel > 0;
  const cutterRate = cuttersPowered ? 13 : Math.min(13, run.speed * 1.45);
  run.cutterAngle = (run.cutterAngle + dt * cutterRate) % (Math.PI * 2);
  if (!launching && !inWater() && travel > 0) {
    const endRow = Math.floor((run.z + cutter + .35) / cellSize);
    for (let row = firstRow; row <= endRow; row++) {
      mow(row, (previousX + run.x) / 2, halfWidth);
    }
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
  if (noticeUntil && elapsed >= noticeUntil) {
    noticeUntil = 0;
    byId("partNotice").textContent = "";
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

function railCenter(z) {
  return -4.6 * Math.sin(Math.PI * (z + 7) / 82);
}

function railHeight(z) {
  return z < launchEdge ? .06 : .06 + launchDrop * clamp((8 - z) / (8 - launchEdge), 0, 1);
}

function drawTrack(row) {
  const z = row * cellSize;
  if (z < 0 || z >= stationDistance) return;
  const end = Math.min(stationDistance, z + cellSize + .035);
  const x = railCenter(z);
  const trestle = riverRow(row);
  const visible = trestle || z < 8 || rand(row, 826) < .07 ||
    !grass(cellCol(x - .53), row) || !grass(cellCol(x + .53), row);
  if (!visible) return;

  function strip(from, to, left, right, color, lift = 0) {
    const nearX = railCenter(from);
    const farX = railCenter(to);
    polygon([
      project(nearX + left, from, railHeight(from) + lift),
      project(nearX + right, from, railHeight(from) + lift),
      project(farX + right, to, railHeight(to) + lift),
      project(farX + left, to, railHeight(to) + lift),
    ], color);
  }
  if (trestle) {
    strip(z, end, -.94, .94, "#68492d", .11);
    strip(z, end, -.82, .82, "#9d7346", .16);
  }
  strip(z + .12, Math.min(end, z + .33), -.9, .9, "#604128", .18);
  for (const side of [-1, 1]) {
    const offset = side * .53;
    strip(z, end, offset - .09, offset + .09, "#51433e", .22);
    strip(z, end, offset - .048, offset + .048, "#c7ac83", .25);
  }
}

function drawRailPart(row) {
  const part = partsByRow.get(row);
  if (!part || installedParts.has(part.id)) return;
  const p = project(part.x, row * cellSize);
  const scale = p.scale;
  if (p.x < -40 || p.x > width + 40) return;
  ctx.save();
  ctx.translate(p.x, p.y - scale * (30 + Math.sin(elapsed * 3) * 3));
  ctx.scale(scale, scale);
  ellipse(0, 29, 13, 4, "#33462788");
  ellipse(0, 0, 20, 20, "#f8c95545");
  switch (part.id) {
    case "lamp":
      ctx.fillStyle = "#995920";
      ctx.fillRect(-9, -9, 18, 20);
      ellipse(0, -1, 10, 10, "#eaa427");
      ellipse(0, -1, 6, 6, "#fff3a0");
      break;
    case "wheel":
      ellipse(0, 0, 13, 13, "#304351");
      ellipse(0, 0, 9, 9, "#b35c3a");
      ctx.fillStyle = "#ead09b";
      ctx.fillRect(-2, -9, 4, 18);
      ctx.fillRect(-9, -2, 18, 4);
      break;
    case "rod":
      ctx.rotate(-.53);
      ctx.fillStyle = "#a6b9be";
      ctx.fillRect(-14, -4, 28, 8);
      for (const x of [-14, 14]) {
        ellipse(x, 0, 5.5, 5.5, "#697f89");
        ellipse(x, 0, 2.4, 2.4, "#263e52");
      }
      break;
    case "whistle":
      ctx.fillStyle = "#f8bc48";
      ctx.fillRect(-5, -13, 10, 24);
      ellipse(0, -13, 7, 3.5, "#ffe29a");
      ctx.fillStyle = "#9a6128";
      ctx.fillRect(-5, -3, 8, 3);
      break;
    case "boiler":
      ctx.fillStyle = "#4d6770";
      ctx.fillRect(-13, -8, 23, 16);
      ellipse(9, 0, 7, 8, "#bec5af");
      ellipse(9, 0, 4, 5, "#556b71");
      ctx.fillStyle = "#e0a948";
      ctx.fillRect(-9, -9, 3, 18);
      break;
  }
  ctx.restore();
}

function drawPartMarkers() {
  if (mode !== "run") return;
  ctx.save();
  ctx.font = "bold 12px sans-serif";
  ctx.textAlign = "center";
  ctx.lineWidth = 2;
  // Draw the nearest marker last so it stays readable when markers overlap.
  for (let i = trainParts.length - 1; i >= 0; i--) {
    const part = trainParts[i];
    const z = Math.round(part.distance / cellSize) * cellSize;
    const ahead = z - cameraZ;
    if (installedParts.has(part.id) || ahead < 0 || ahead > 58) continue;
    const point = project(part.x, z, 1.75);
    const x = clamp(point.x, 18, width - 18);
    const bob = Math.sin(elapsed * 4.5) * 3;
    const y = point.y - 8 + bob;
    const size = 10 + 5 * (1 - ahead / 58);
    const offset = clamp(point.x - x, -12, 12);
    polygon([
      { x: x - size * .40, y: y - size * 1.9 },
      { x: x + size * .40, y: y - size * 1.9 },
      { x: x + size * .40, y: y - size },
      { x: x + size, y: y - size },
      { x: x + offset, y },
      { x: x - size, y: y - size },
      { x: x - size * .40, y: y - size },
    ], "#87ff42", "#13472a");
    if (ahead > 15) continue;
    const labelWidth = ctx.measureText(part.name).width + 14;
    const labelX = clamp(x, labelWidth / 2, width - labelWidth / 2);
    const labelY = y - size * 1.9 - 5;
    ctx.fillStyle = "#234332";
    ctx.fillRect(labelX - labelWidth / 2, labelY - 15, labelWidth, 17);
    ctx.fillStyle = "#edffd8";
    ctx.fillText(part.name, labelX, labelY - 2);
  }
  ctx.restore();
}

function drawStation(row) {
  if (row !== Math.floor(stationDistance / cellSize)) return;
  const point = project(railCenter(stationDistance) - 3, stationDistance);
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.scale(point.scale, point.scale);
  ctx.fillStyle = "#ae7851";
  ctx.fillRect(-28, -31, 56, 31);
  polygon([{x:-35,y:-30},{x:0,y:-52},{x:35,y:-30}], "#752b32");
  ctx.fillStyle = "#623d30";
  ctx.fillRect(-7, -21, 14, 21);
  ctx.fillStyle = "#ffe1a1";
  ctx.font = "bold 8px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("ORCHARD", 0, -23);
  ctx.restore();
}

function drawOrchardTrain() {
  if (!trainCalled || mode !== "home") return;
  const progress = trainArrival === null ? 1 : clamp((elapsed - trainArrival) / 5, 0, 1);
  const z = 9 + 57 * (1 - progress) ** 2;
  const wagonZ = z + 4.3;
  const wagon = project(railCenter(wagonZ), wagonZ, railHeight(wagonZ));
  ctx.save();
  ctx.translate(wagon.x, wagon.y);
  ctx.scale(wagon.scale, wagon.scale);
  for (const x of [-17, 17]) ellipse(x, -4, 6, 7, "#243443");
  ctx.fillStyle = "#704932";
  ctx.fillRect(-22, -15, 44, 11);
  for (const x of [-17, 1]) {
    ctx.fillStyle = "#c18548";
    ctx.fillRect(x, -26, 16, 14);
    for (let i = 0; i < 3; i++) {
      ellipse(x + 4 + i * 4, -27, 3, 3, x < 0 ? "#e84843" : "#ffa630");
    }
  }
  ctx.restore();
  const p = project(railCenter(z), z, railHeight(z));
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(p.scale, p.scale);
  ellipse(0, 2, 27, 8, "#24423380");
  for (const x of [-19, 19]) ellipse(x, -5, 7, 8, "#243443");
  ctx.fillStyle = "#962e36";
  ctx.fillRect(-22, -32, 44, 29);
  ctx.fillStyle = "#3e6750";
  ctx.fillRect(-16, -52, 32, 22);
  ctx.fillStyle = "#29443b";
  ctx.fillRect(-20, -54, 40, 5);
  ctx.fillStyle = "#ffdc83";
  ctx.fillRect(-10, -48, 8, 9);
  ctx.fillRect(2, -48, 8, 9);
  ellipse(0, -21, 15, 14, "#254857");
  ellipse(0, -21, 11, 10, "#597681");
  ellipse(0, -32, 6, 6, "#fff0a5");
  ctx.fillStyle = "#2a4152";
  ctx.fillRect(-4, -46, 8, 13);
  ctx.fillRect(-6, -48, 12, 4);
  polygon([{x:-23,y:-8},{x:23,y:-8},{x:27,y:0},{x:-27,y:0}], "#dbac55");
  for (let i = 0; i < 3; i++) {
    const phase = (elapsed * .75 + i / 3) % 1;
    ellipse(-phase * 18, -49 - phase * 34, 4 + phase * 7, 3 + phase * 5,
      "rgba(255,248,222," + (1 - phase) * .64 + ")");
  }
  ctx.restore();
}

function drawFruitPlant(row) {
  const plant = fruitPlantAt(row);
  if (!plant) return;
  const point = project(columnX(plant.col), row * cellSize);
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.scale(point.scale, point.scale);
  ellipse(4, 2, 20, 7, "#244e3270");
  if (cutPlants.has(plant.id)) {
    ctx.fillStyle = "#855033";
    ctx.fillRect(-7, -8, 14, 8);
    ellipse(0, -8, 7, 3.5, "#ffce84");
    ellipse(0, -8, 3.5, 1.5, "#bd8150");
  } else {
    const apple = plant.fruit === "apple";
    ctx.fillStyle = "#875637";
    ctx.fillRect(-4, -32, 8, 32);
    ctx.fillStyle = "#c78b50";
    ctx.fillRect(-3, -26, 2, 23);
    ellipse(0, -39, 23, 24, "#175a38");
    ellipse(-8, -46, 15, 16, apple ? "#489f3e" : "#469742");
    ellipse(10, -43, 13, 16, "#2e853e");
    ellipse(0, -55, 12, 10, "#78bd55");
    for (const [x, y] of [[-11, -44], [10, -49], [1, -35], [14, -33], [-2, -58]]) {
      ellipse(x, y, 4.8, 4.8, apple ? "#ee4049" : "#ffac28");
      ellipse(x - 1.4, y - 1.5, 1.35, 1.35, apple ? "#ffbb99" : "#ffec8c");
    }
  }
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
    const spriteKind = kind || naturalGrass(col, row);
    const r = rand(col, row);
    const point = project(columnX(col) + (r - .5) * .31, z + (r - .5) * .46);
    const sprite = blades[spriteKind][Math.floor(r * 8)];
    const w = (44 + 6 * r) * point.scale * stride;
    const verge = z % 82 > 29 && z % 82 < 48;
    const baseHeight = spriteKind === 2 ? 56 + 14 * r : 40 + 12 * r;
    const h = (kind ? baseHeight * (verge ? .65 : 1) : 8 + 4 * r) * point.scale;
    const breeze = Math.sin(elapsed * 2 + z * .31 + col * .7) * point.scale * 1.9 * (kind ? 1 : .15);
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
  }
}

function disc(x,y,r,flat) {
  const upgrades = profile.levels.blade - 1;
  const teeth = 4 + upgrades * 2;
  const metal = ctx.createLinearGradient(x-r,y-r,x+r,y+r);
  for (const [stop,color] of [[0,"#809bb1"],[.34,"white"],[.51,"#b6cfdd"],[.72,"white"],[1,"#7896af"]]) metal.addColorStop(stop,color);
  const points = [];
  const rotation = mode === "home" ? elapsed * .9 : run.cutterAngle;
  for (let i=0;i<teeth*3;i++) {
    const angle = i*Math.PI*2/(teeth*3) + rotation;
    const radius = r * (i%3===0 ? (teeth<10 ? .42 : .81) : i%3===1 ? 1 : .91);
    points.push({x:x+Math.cos(angle)*radius,y:y+Math.sin(angle)*radius*flat});
  }
  polygon(points.map(point => ({ x: point.x, y: point.y + r * .11 })), "#243950");
  ctx.save();
  ctx.lineWidth = Math.max(1.5, r * .075);
  polygon(points, metal, "#263d55");
  ctx.restore();
  // An off-center painted mark makes rotation legible on high-tooth cutters.
  ellipse(x + Math.cos(rotation) * r * .58, y + Math.sin(rotation) * r * .58 * flat,
    r * .13, r * .085 * flat, "#385875");
  ellipse(x, y, r * .31, r * .31 * flat, "#45657d");
  ellipse(x, y - 1, r * .21, r * .21 * flat, "#ffca42");
  ellipse(x - r * .055, y - r * .08, r * .075, r * .05, "#fff4ac");
}

function drawRig(front) {
  const stage = tier("vehicle");
  const cutters = tier("blade")+1;
  const yaw = front ? .58 : run.tilt*.27;
  const direction = front ? 1 : -1;
  const point = ([x,z,h]) => ({
    x:24*(x*Math.cos(yaw)+z*Math.sin(yaw)),
    y:direction*(front ? 10 : Math.min(24, height * .027))*(z*Math.cos(yaw)-x*Math.sin(yaw))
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
  const wood = ["#8b4d27", "#ad6837", "#e5a963"];
  const steel = ["#2c4356", "#405a68", "#94aeb5"];
  const wheels = [
    [-.97, -.94], [.97, -.94],
    [-.97, .72], [.97, .72],
  ].slice(0, profile.levels.vehicle - 1);
  const wheelRadius = 10 + stage * 1.5;
  const wheel=(x,z,r)=>{
    const p=point([x,z,r/24]);
    ellipse(p.x,p.y,r*.76,r,"#19233a");
    ellipse(p.x-2,p.y,r*.57,r*.92,"#354052");
    ellipse(p.x-3,p.y,r*.32,r*.57,"#ffe9a4");
    ellipse(p.x-3,p.y,r*.16,r*.32,"#63758a");
  };
  function deck() {
    const spacing = 1.78;
    for (let i = cutters - 1; i >= 0; i--) {
      const offset = (i - (cutters - 1) / 2) * spacing;
      const hub = [offset, cutterReach, .22];
      rod([offset * .3, 1.28, .34], hub, 4.4, "#263d55");
      rod([offset * .3, 1.28, .34], hub, 2.5, stage ? "#f3a949" : "#c3d8e5");
    }
    for (let i = cutters - 1; i >= 0; i--) {
      const offset = (i - (cutters - 1) / 2) * spacing;
      const center = point([offset, cutterReach, .22]);
      disc(center.x, center.y, 22, front ? .62 : .76);
    }
  }
  ellipse(0, 3, 31, 17, "#18363366");
  const farSide = direction * yaw > 0 ? 1 : -1;
  for (const [x, z] of wheels) {
    if (Math.sign(x) === farSide) wheel(x, z, wheelRadius);
  }
  block(.82, -1.27, 1.28, .12, .43, wood);
  for (const x of [-.27, .27]) {
    rod([x, -1.24, .44], [x, 1.25, .44], 1.5, "#905729");
  }
  for (const x of [-.68, .68]) {
    for (const z of [-.99, .96]) ball([x, z, .45], 2, 1.5, "#ffe0a5");
  }
  if (stage) {
    block(.56, -1.1, -.3, .43, .73 + stage * .05, steel);
    block(.46, -.23, .48, .43, .73, ["#88461d", "#bd6729", "#f9b851"]);
    for (const z of [-.92, -.72, -.52]) {
      rod([-.4, z, .74 + stage * .05], [.4, z, .74 + stage * .05], 2, "#425661");
    }
  }
  for (const [x, z] of wheels) {
    if (Math.sign(x) !== farSide) wheel(x, z, wheelRadius);
  }
  deck();
}

function drawCard(icon,key) {
  const fieldContext=ctx;
  ctx=icon.getContext("2d");
  ctx.translate(120,60);
  if(key==="vehicle") {
    const scale=tier(key)>=2 ? .84 : tier(key) ? 1.24 : 1.65;
    ctx.scale(scale,scale);
    ctx.translate(-12,tier(key)>=2?18:-11);
    drawRig(true);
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
    const p=project(puff.x,puff.z,.8+puff.age*2.6);
    ellipse(p.x,p.y,3+puff.age*12,3+puff.age*10,"rgba(239,245,255,"+(.78-puff.age)+")");
  }
}

function drawParticles() {
  for (const particle of particles) {
    if (particle.z < cameraZ - 8) continue;
    const point = project(particle.x, particle.z, particle.y);
    ctx.globalAlpha = Math.min(1, particle.life * 3);
    ellipse(point.x, point.y, 3.1 * point.scale,
      (particle.color ? 2.9 : 1.35) * point.scale,
      particle.color || (particle.kind === 1 ? "#cbe779" : "#ffdc72"), particle.spin);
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
    drawTrack(row);
    windmill(row);
    if (mode !== "home" && !mowerDrawn && row * cellSize < cameraZ - 2.4) {
      drawMower();
      drawParticles();
      mowerDrawn = true;
    }
    drawGrassRow(row);
    drawFruitPlant(row);
    drawRailPart(row);
    drawStation(row);
    drawFence(row);
  }
  bridgeBeacon();
  drawPartMarkers();
  drawOrchardTrain();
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


