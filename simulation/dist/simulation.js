"use strict";

const actions = {
  sell: { message: "Sell soon", symbol: "!" },
  cool: { message: "Check cold-storage options", symbol: "❄" },
  review: { message: "Review short-term storage", symbol: "!" },
  monitor: { message: "Conditions acceptable: continue monitoring", symbol: "✓" },
};

const testCases = [
  { temperature: 12, humidity: 92, hours: 10 },
  { temperature: 20, humidity: 90, hours: 24 },
  { temperature: 32, humidity: 70, hours: 12 },
  { temperature: 32, humidity: 70, hours: 60 },
  { temperature: 14, humidity: 92, hours: 110 },
  { temperature: 14, humidity: 98, hours: 20 },
];

function evaluate({ temperature, humidity, hours }) {
  if (hours > 96) {
    return { status: "sell", reason: "The batch is past 96 hours since harvest." };
  }
  if (temperature > 25 && hours > 48) {
    return { status: "sell", reason: "Temperature is above 25 °C and the batch is past 48 hours since harvest." };
  }
  if (temperature > 25) {
    return { status: "cool", reason: "Temperature is above 25 °C and the batch is 48 hours old or less." };
  }

  const reviewReasons = [];
  if (temperature > 15) reviewReasons.push("Temperature is above 15 °C.");
  if (humidity < 85 || humidity > 95) reviewReasons.push("Humidity is outside 85–95%.");
  if (hours > 48) reviewReasons.push("The batch is past 48 hours since harvest.");
  if (reviewReasons.length) {
    return { status: "review", reason: reviewReasons.join(" ") };
  }
  return {
    status: "monitor",
    reason: "Temperature is 15 °C or lower, humidity is 85–95%, and the batch is 48 hours old or less.",
  };
}

const get = id => document.getElementById(id);
const fields = Object.fromEntries(["temperature", "humidity", "hours"].map(key => [
  key, { slider: get(key), entry: get(key + "-value"), reading: get(key + "-reading") },
]));
const format = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const cropSelect = get("crop");
const speed = get("speed");
const play = get("play");
const door = get("door");
const tour = get("tour");
const scenarioButtons = document.querySelectorAll("[data-case]");
const ruleRows = document.querySelectorAll("[data-rule]");
const cropScenarios = get("crop-scenarios");
const maxHours = Number(fields.hours.slider.max);
const model = createStorageModel(get("storage-view"));
const chart = createStorageChart(get("history-chart"));
const saveKey = "shared-crop-storage-demo-v2";
const rawCase = new URLSearchParams(location.search).get("case");
const entryCase = /^[1-6]$/.test(rawCase ?? "") ? Number(rawCase) : null;

let settings = { crop: "tomato", temperature: 12, humidity: 92, open: false, ethylene: false, speed: 3600 };
let batch = makeBatch(12, 92, 10);
let sensor = { temperature: 12, humidity: 92, failed: false, samples: 0 };
let bands = {};
let snapshot = true;
let decision = evaluate({ ...sensor, hours: batch.hours });
let historyPoints = [];
let fastForwards = [];
let hoursPreview = null;
let log = [];
let frameId = null;
let lastFrame = null;
let lastRender = 0;
let lastPoll = null;
let lastGood = null;
let lastSave = 0;
let tourTime = null;
let tourStage = "";
let canSave = true;

function setText(id, value) {
  const element = get(id);
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function addLog(message) {
  log.push("[" + batch.hours.toFixed(1) + " h] " + message);
  log = log.slice(-40);
  const serial = get("serial-log");
  serial.textContent = log.join("\n");
  serial.scrollTop = serial.scrollHeight;
}

function chartPoint() {
  return { h: batch.hours, air: batch.air, pulp: batch.pulp, rh: relativeHumidity(batch), quality: batch.quality };
}

function currentHistory() {
  const point = chartPoint();
  return historyPoints.at(-1)?.h === point.h ? historyPoints : [...historyPoints, point];
}

function advance(hours) {
  let remaining = Math.min(hours, maxHours - batch.hours);
  while (remaining > 1e-8) {
    const nextHour = Math.floor(batch.hours + 1e-8) + 1;
    const dt = Math.min(remaining, 0.25, nextHour - batch.hours);
    stepStorage(batch, settings, dt);
    remaining -= dt;
    if (Math.abs(batch.hours - nextHour) < 1e-8) {
      batch.hours = nextHour;
      historyPoints.push(chartPoint());
    }
  }
}

function fastForwardTo(hours) {
  const start = batch.hours;
  if (historyPoints.at(-1)?.h !== start) historyPoints.push(chartPoint());
  advance(hours - start);
  if (batch.hours > start) fastForwards.push({ start, end: batch.hours });
  if (historyPoints.at(-1)?.h !== batch.hours) historyPoints.push(chartPoint());
  if (!sensor.failed) {
    Object.assign(sensor, readDht(batch, sensor.samples));
    lastGood = performance.now();
  }
}

function save() {
  if (!canSave || entryCase !== null) return;
  try {
    localStorage.setItem(saveKey, JSON.stringify({
      settings, batch, sensor, bands, snapshot, decision, historyPoints, fastForwards, log,
    }));
  } catch {
    canSave = false;
    setText("save-status", "Browser storage is unavailable. Leave this tab open to keep the batch.");
  }
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(saveKey));
    if (!saved) return false;
    if (!Object.hasOwn(cropGuidance, saved.settings?.crop)
      || ![1, 60, 600, 3600].includes(saved.settings.speed)
      || !["temperature", "humidity"].every(key => Number.isFinite(saved.settings[key]) && Number.isFinite(saved.sensor?.[key]))
      || !["air", "pulp", "vapour", "hours", "quality", "colour", "condensate", "chillHours"].every(key => Number.isFinite(saved.batch?.[key]))
      || saved.batch.hours < 0 || saved.batch.hours > maxHours
      || !Array.isArray(saved.historyPoints) || !Array.isArray(saved.log)
      || !Object.hasOwn(actions, saved.decision?.status)) return false;
    ({ settings, batch, sensor, bands, snapshot, decision, historyPoints, log } = saved);
    fastForwards = Array.isArray(saved.fastForwards) ? saved.fastForwards : [];
    return true;
  } catch {
    return false;
  }
}

function syncControl(key, syncEntry = true) {
  const { slider, entry } = fields[key];
  slider.value = key === "hours" ? roundTenth(batch.hours) : settings[key];
  if (syncEntry) entry.value = slider.value;
  updateSliderFill(slider);
}

function updateSliderFill(slider) {
  const min = Number(slider.min), max = Number(slider.max);
  slider.style.setProperty("--fill", (100 * (Number(slider.value) - min) / (max - min)) + "%");
}

function currentReadings() {
  return { temperature: sensor.temperature, humidity: sensor.humidity, hours: roundTenth(batch.hours) };
}

function pickAction(readings, reference) {
  if (sensor.failed) return decision;
  if (settings.crop === "tomato") {
    return snapshot ? evaluate(readings) : tomatoController({ ...readings, hours: batch.hours }, bands);
  }
  return {
    status: reference.matches ? "monitor" : "review",
    reason: "The monitor compares sampled air readings with the crop's published targets.",
  };
}

function render(now = performance.now()) {
  const crop = settings.crop;
  const profile = cropGuidance[crop];
  const tomato = crop === "tomato";
  const readings = currentReadings();
  const reference = compareStorage(profile, readings);
  const prior = decision.status;
  decision = pickAction(readings, reference);
  const { status, reason } = decision;
  if (prior !== status || (log.length === 2 && !sensor.failed)) addLog("ACTION=" + status.toUpperCase());
  const message = tomato ? actions[status].message
    : status === "monitor" ? "Readings match storage targets" : "Review storage settings";
  const displayStatus = sensor.failed ? "sell" : status;
  const displayMessage = sensor.failed ? "SENSOR ERROR" : message;
  const elapsedHours = hoursPreview ?? readings.hours;
  const clockHeld = tourStage === "hot";
  const label = sensor.failed ? "LAST VALID READINGS" : tomato
    ? (snapshot ? "PROJECT REPORT ACTION" : "LIVE CONTROLLER ACTION") : "STORAGE TARGET CHECK";

  setText("result-type", label);
  setText("reason-title", tomato ? "Why this action?" : "How this is checked");
  setText("signal", sensor.failed ? "!" : actions[status].symbol);
  setText("recommendation", displayMessage);
  setText("reason", sensor.failed
    ? (frameId === null ? "Holding the last valid readings. Run the timer to retry the sensor."
      : "Holding the last valid readings and action until the next successful poll.") : reason);
  get("display").dataset.status = displayStatus;
  get("fault").disabled = frameId === null || sensor.failed || tourTime !== null;
  setText("temperature-reading", format.format(readings.temperature));
  setText("humidity-reading", format.format(readings.humidity));
  setText("hours-label", hoursPreview !== null ? "PREVIEW" : clockHeld ? "HELD" : "ELAPSED");
  setText("hours-reading", format.format(elapsedHours));
  const rangeLabel = ([min, max]) => min === max ? String(min) : min + "–" + max;
  setText("target", rangeLabel(profile.temperature) + " °C · " + rangeLabel(profile.humidity) + "% RH");
  setText("comparison", reference.text);
  setText("storage-context", profile.storage);
  const note = storageNote(crop, readings.temperature);
  setText("cold-note", note);
  get("cold-note").hidden = !note;
  get("crop-source").href = profile.source;
  setText("crop-source", "UC Davis " + profile.name.toLowerCase() + " fact sheet");
  get("ethylene-control").hidden = crop !== "cucumber";

  if (frameId !== null && document.activeElement !== fields.hours.entry) syncControl("hours");
  play.disabled = batch.hours >= maxHours;
  setText("play", frameId === null ? "Run timer" : "Pause timer");
  for (const button of [door, get("model-door")]) {
    button.setAttribute("aria-pressed", String(settings.open));
    setText(button.id, settings.open ? "Close crate" : "Open crate");
  }
  get("model").dataset.crate = settings.open ? "open" : "closed";
  setText("viewport-crate", settings.open ? "Crate open" : "Crate closed");
  setText("viewport-crop", profile.name + " batch");
  const room = crateRoom.temperature + " °C, " + crateRoom.humidity + "% RH";
  setText("door-note", settings.open ? "Crate open · room air at " + room + "."
    : "Opening exchanges air with the simulated room (" + room + ").");
  setText("timer-label", settings.speed === 3600 ? "1 simulated h per real second"
    : settings.speed === 600 ? "10 simulated min per real second"
      : settings.speed === 60 ? "1 simulated min per real second" : "Real time");
  setText("sensor-status", snapshot && !sensor.failed ? "Report or demo snapshot · exact loaded air readings"
    : (sensor.failed ? "Sensor error · " : "") + (lastGood === null ? "last valid reading restored"
      : "Last valid air reading " + Math.floor(Math.max(0, now - lastGood) / 1000) + " s ago") + (frameId === null ? " · paused" : ""));

  const condensed = batch.condensate > 0.02;
  const days = modelTimeRemaining(batch, crop);
  setText("quality", format.format(roundTenth(batch.quality)) + " / 100");
  const roundedDays = Math.round(days);
  const outsideModelRange = batch.air < 0 || batch.air > 40 || batch.pulp < 0 || batch.pulp > 40;
  setText("shelf-life", outsideModelRange ? "Outside model range"
    : days === 0 ? "Threshold reached" : days < 1 ? "Under 1 day"
      : "About " + roundedDays + (roundedDays === 1 ? " day" : " days"));
  setText("pulp", format.format(batch.pulp) + " °C");
  setText("condensation", condensed ? "Condensation" : "Dry");
  setText("chart-summary", "At " + format.format(batch.hours) + " h, modeled air is " + format.format(batch.air)
    + " °C, pulp is " + format.format(batch.pulp) + " °C and relative humidity is "
    + format.format(relativeHumidity(batch)) + "%. Quality is " + format.format(batch.quality) + " out of 100.");
  chart(currentHistory(), fastForwards, crop);
  get("fast-forward-key").hidden = fastForwards.length === 0;

  for (const button of scenarioButtons) {
    button.setAttribute("aria-pressed", String(tomato && snapshot && matchesReadings(testCases[button.dataset.case], readings)));
  }
  for (const button of cropScenarios.querySelectorAll("[data-example]")) {
    const example = profile.examples?.[button.dataset.example];
    button.setAttribute("aria-pressed", String(Boolean(snapshot && example && matchesReadings(example, readings))));
  }
  for (const row of ruleRows) {
    row.setAttribute("aria-current", String(tomato && snapshot && !sensor.failed && row.dataset.rule === status));
  }

  setText("telemetry", JSON.stringify({
    t: sensor.temperature, rh: sensor.humidity, age_h: readings.hours, action: status,
    sensor_ok: !sensor.failed, crop, pulp_c: roundTenth(batch.pulp), quality: roundTenth(batch.quality),
  }, null, 2));
  get("model-readout").dataset.status = displayStatus;
  setText("model-result", displayMessage);
  setText("model-air-label", sensor.failed ? "Last air reading" : "Air temperature");
  setText("model-humidity-label", sensor.failed ? "Last humidity reading" : "Humidity");
  setText("model-air", format.format(readings.temperature) + " °C");
  setText("model-humidity", format.format(readings.humidity) + "% RH");
  setText("model-pulp", format.format(batch.pulp) + " °C");
  setText("model-hours-label", hoursPreview !== null ? "Age preview" : clockHeld ? "Batch age · held" : "Batch age");
  setText("model-hours", format.format(elapsedHours) + " h");
  setText("model-moisture", condensed ? "Condensation" : "Dry");
  model.update({
    crop, readings, status: displayStatus,
    running: frameId !== null && !clockHeld, clockHeld, hoursPreview, sensorFailed: sensor.failed,
    colour: batch.colour, condensed, condensate: batch.condensate, open: settings.open,
  });
}

function matchesReadings(example, readings) {
  return Object.keys(fields).every(key => example[key] === readings[key]);
}

function renderExamples() {
  const profile = cropGuidance[settings.crop];
  const tomato = settings.crop === "tomato";
  get("scenario-list").hidden = !tomato;
  cropScenarios.hidden = tomato;
  setText("scenarios-title", tomato ? "Tomato report test cases" : profile.name + " storage examples");
  setText("scenarios-intro", tomato
    ? "Load a report snapshot to reproduce its expected action. Run the timer to switch to the live controller."
    : "Load an example to compare its conditions with the published storage targets.");
  cropScenarios.replaceChildren();
  for (const [index, example] of (profile.examples ?? []).entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "scenario";
    button.dataset.example = index;
    const { matches } = compareStorage(profile, example);
    button.dataset.tone = matches ? "monitor" : "review";
    const title = document.createElement("strong");
    title.textContent = example.label;
    const values = document.createElement("span");
    values.className = "case-values";
    values.textContent = example.temperature + " °C · " + example.humidity + "% RH · " + example.hours + " h";
    const result = document.createElement("span");
    result.className = "case-result";
    result.textContent = matches ? "Matches storage targets" : "Review storage settings";
    button.append(title, values, result);
    button.addEventListener("click", () => loadExample(example));
    cropScenarios.append(button);
  }
}

function refreshControls() {
  cropSelect.value = settings.crop;
  speed.value = settings.speed;
  get("ethylene").checked = settings.ethylene;
  for (const key of Object.keys(fields)) syncControl(key);
  renderExamples();
}

function stopTimer() {
  if (frameId !== null) cancelAnimationFrame(frameId);
  frameId = null;
  lastFrame = null;
}

function finishTour(message = "") {
  if (tourTime === null) return;
  tourTime = null;
  tourStage = "";
  setText("tour", "Start 60 s tour");
  get("tour-tray").hidden = !message;
  setText("tour-status", message);
  setText("tour-tray-action", "Dismiss");
}

function beginBatch(temperature, humidity, hours, message, reportSnapshot) {
  batch = makeBatch(temperature, humidity, hours);
  sensor = { temperature: roundTenth(temperature), humidity: roundTenth(humidity), failed: false, samples: 0 };
  bands = {};
  snapshot = reportSnapshot;
  historyPoints = [chartPoint()];
  fastForwards = [];
  hoursPreview = null;
  lastPoll = null;
  lastGood = performance.now();
  settings.open = false;
  log = [];
  addLog("BOOT · " + message);
  addLog("T=" + temperature.toFixed(1) + " H=" + humidity.toFixed(1));
}

function loadExample(example, crop = settings.crop, scroll = true) {
  stopTimer();
  finishTour();
  Object.assign(settings, { crop, temperature: example.temperature, humidity: example.humidity });
  beginBatch(example.temperature, example.humidity, example.hours, "Snapshot loaded · prior exposure unknown", true);
  refreshControls();
  render();
  save();
  if (scroll) get("monitor-title").scrollIntoView({ block: "nearest" });
}

function poll(now) {
  if (lastPoll !== null && now - lastPoll < 2000) return;
  lastPoll = now;
  sensor.samples++;
  if (tourTime === null && !sensor.failed && sensor.samples % 45 === 0) {
    sensor.failed = true;
    addLog("SENSOR ERROR · holding last values");
    return;
  }
  if (sensor.failed) addLog("SENSOR RECOVERED");
  Object.assign(sensor, readDht(batch, sensor.samples), { failed: false });
  lastGood = now;
  addLog("T=" + sensor.temperature.toFixed(1) + " H=" + sensor.humidity.toFixed(1));
}

function setOpen(open) {
  settings.open = open;
  addLog(open ? "CRATE OPEN" : "CRATE CLOSED");
}

function tourUpdate(delta) {
  if (tourTime === null) return;
  tourTime += delta;
  const next = tourTime >= 60 ? "done" : tourTime >= 42 ? "hot" : tourTime >= 36 ? "moisture"
    : tourTime >= 28 ? "recover" : tourTime >= 18 ? "open" : tourTime >= 7 ? "monitor" : "load";
  if (next === tourStage) return;
  tourStage = next;
  const descriptions = {
    load: "Batch loaded. Watch the initial air and pulp readings.",
    monitor: "Monitor. The closed crate is holding its target.",
    open: "Crate open. Compare the temperature and humidity traces.",
    recover: "Crate closed. The pulp takes longer than the air to recover.",
    moisture: "The incoming room air cooled to saturation. Look for 100% RH on the chart and condensation in the 3D view.",
    hot: "Cooling interrupted. The shaded interval shows the fast-forward to 60 h. The clock holds here so you can inspect Sell soon.",
    done: "Tour complete. The batch is held at 60 h with Sell soon on the controller.",
  };
  setText("tour-status", descriptions[next]);
  if (next === "open") setOpen(true);
  if (next === "recover") setOpen(false);
  if (next === "hot") {
    settings.temperature = 30;
    settings.humidity = 60;
    syncControl("temperature");
    syncControl("humidity");
    addLog("TOUR · cooling interrupted, advancing to 60 h");
    fastForwardTo(60);
  }
  if (next === "done") {
    stopTimer();
    syncControl("hours");
    finishTour(descriptions.done);
  }
}

function tick(now) {
  const delta = lastFrame === null ? 0 : limit((now - lastFrame) / 1000, 0, 0.25);
  lastFrame = now;
  if (tourStage !== "hot") advance(delta * settings.speed / 3600);
  tourUpdate(delta);
  poll(now);
  if (batch.hours >= maxHours && frameId !== null) {
    stopTimer();
    syncControl("hours");
    finishTour();
  }
  if (now - lastRender >= 160 || frameId === null) {
    lastRender = now;
    render(now);
  }
  if (now - lastSave >= 1500 || frameId === null) {
    lastSave = now;
    save();
  }
  if (frameId !== null) frameId = requestAnimationFrame(tick);
}

function startTimer() {
  if (frameId !== null || batch.hours >= maxHours) return;
  snapshot = false;
  frameId = requestAnimationFrame(tick);
  render();
  save();
}

function edit(key, value, syncEntry) {
  finishTour();
  if (key === "hours") {
    stopTimer();
    hoursPreview = null;
    if (value > batch.hours) {
      snapshot = false;
      const previous = batch.hours;
      fastForwardTo(value);
      addLog("CLOCK ADVANCED · simulated " + (batch.hours - previous).toFixed(1) + " h at the current settings");
    } else if (value < batch.hours) {
      snapshot = false;
      batch.hours = value;
      historyPoints = [chartPoint()];
      fastForwards = [];
      addLog("CLOCK REWOUND · accrued quality loss retained");
    }
  } else {
    settings[key] = value;
  }
  syncControl(key, syncEntry);
  render();
  save();
}

for (const [key, { slider, entry }] of Object.entries(fields)) {
  slider.addEventListener("input", () => {
    if (key === "hours") {
      stopTimer();
      finishTour();
      hoursPreview = slider.valueAsNumber;
      entry.value = slider.value;
      updateSliderFill(slider);
      render();
    } else {
      edit(key, slider.valueAsNumber, true);
    }
  });
  if (key === "hours") {
    slider.addEventListener("change", () => edit(key, slider.valueAsNumber, true));
    slider.addEventListener("pointercancel", () => {
      hoursPreview = null;
      syncControl("hours");
      render();
    });
  }
  entry.addEventListener("input", () => {
    if (key !== "hours" && entry.validity.valid && Number.isFinite(entry.valueAsNumber)) edit(key, entry.valueAsNumber, false);
  });
  entry.addEventListener("change", () => {
    const previous = key === "hours" ? batch.hours : settings[key];
    const parsed = Number.isFinite(entry.valueAsNumber) ? entry.valueAsNumber : previous;
    edit(key, roundTenth(limit(parsed, Number(slider.min), Number(slider.max))), true);
  });
}

play.addEventListener("click", () => {
  if (frameId === null) return startTimer();
  stopTimer();
  finishTour();
  syncControl("hours");
  render();
  save();
});

function loadNewBatch(run) {
  stopTimer();
  finishTour();
  beginBatch(settings.temperature, settings.humidity, 0, "New batch", false);
  syncControl("hours");
  if (run) startTimer();
  else { render(); save(); }
}

get("new-batch").addEventListener("click", () => loadNewBatch(false));
get("model-batch").addEventListener("click", () => loadNewBatch(true));
function toggleCrate() {
  finishTour();
  setOpen(!settings.open);
  startTimer();
  render();
  save();
}
door.addEventListener("click", toggleCrate);
get("model-door").addEventListener("click", toggleCrate);

get("fault").addEventListener("click", () => {
  if (frameId === null || sensor.failed || tourTime !== null) return;
  sensor.failed = true;
  addLog("SENSOR ERROR · injected missed read, holding last values");
  render();
  save();
});

tour.addEventListener("click", () => {
  if (tourTime !== null) {
    stopTimer();
    syncControl("hours");
    finishTour();
    render();
    save();
    return;
  }
  stopTimer();
  settings = { crop: "tomato", temperature: 13.5, humidity: 92, open: false, ethylene: false, speed: 3600 };
  beginBatch(13.5, 92, 0, "Showcase tour", false);
  refreshControls();
  tourTime = 0;
  get("tour-tray").hidden = false;
  setText("tour", "Stop tour");
  setText("tour-tray-action", "Stop tour");
  tourUpdate(0);
  startTimer();
});

get("tour-tray-action").addEventListener("click", () => {
  if (tourTime === null) get("tour-tray").hidden = true;
  else tour.click();
});

cropSelect.addEventListener("change", () => {
  stopTimer();
  finishTour();
  settings.crop = cropSelect.value;
  beginBatch(batch.air, relativeHumidity(batch), 0, "Crop changed · starting fresh quality history", false);
  refreshControls();
  render();
  save();
});

speed.addEventListener("change", () => {
  finishTour();
  settings.speed = Number(speed.value);
  render();
  save();
});

get("ethylene").addEventListener("change", event => {
  settings.ethylene = event.target.checked;
  addLog("NEARBY TOMATOES=" + (settings.ethylene ? "ON" : "OFF"));
  render();
  save();
});

for (const button of scenarioButtons) {
  button.addEventListener("click", () => loadExample(testCases[button.dataset.case], "tomato"));
}

window.addEventListener("pagehide", save);
if (entryCase === null && restore()) {
  addLog("RESTORED · paused for review");
  refreshControls();
  render();
} else {
  loadExample(testCases[(entryCase ?? 1) - 1], "tomato", false);
}
if (entryCase !== null) setText("save-status", "Scenario link · reload to start this case fresh.");
createBatchHistory(() => ({ crop: settings.crop, points: currentHistory(), fastForwards }));
createMarketPricePanel();
