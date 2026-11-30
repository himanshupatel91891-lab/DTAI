"use strict";

const storageParameters = {
  tomato: { reference: 12.5, rh: 90, nominalDays: 14, chill: 10, colourHours: 135 },
  cucumber: { reference: 11, rh: 95, nominalDays: 12, chill: 10, colourHours: 160 },
  mango: { reference: 13, rh: 90, nominalDays: 21, chill: 13, colourHours: 180 },
};
const qualityThreshold = 30;
const crateRoom = { temperature: 30, humidity: 55 };
const limit = (value, min, max) => Math.min(max, Math.max(min, value));
const roundTenth = value => Math.round(value * 10) / 10;
const approach = (value, target, hours, timeConstant) => value + (target - value) * -Math.expm1(-hours / timeConstant);

function saturationDensity(temperature) {
  const vapourPressure = 6.112 * Math.exp(17.62 * temperature / (243.12 + temperature));
  return 216.7 * vapourPressure / (temperature + 273.15);
}

function relativeHumidity(state) {
  return limit(100 * state.vapour / saturationDensity(state.air), 0, 100);
}

function qualityLossRate(state, crop) {
  const settings = storageParameters[crop];
  const dryAir = Math.max(0, settings.rh - relativeHumidity(state));
  const wetSurface = Math.min(1, state.condensate / 0.2);
  const coldStress = Math.max(0, settings.chill - state.pulp);
  const coldExposure = Math.min(1, state.chillHours / 48);
  const base = (100 - qualityThreshold) / (24 * settings.nominalDays);
  return base * 2.3 ** ((limit(state.pulp, -10, 45) - settings.reference) / 10)
    * (1 + dryAir * 0.015 + wetSurface * 0.4)
    * (1 + coldStress * coldExposure * 0.18);
}

function makeBatch(temperature, humidity, hours = 0) {
  return {
    air: temperature, pulp: temperature, vapour: saturationDensity(temperature) * humidity / 100,
    hours, quality: 100, colour: 0, condensate: 0, chillHours: 0,
  };
}

function stepStorage(state, settings, hours) {
  const { crop, open, ethylene } = settings;
  const profile = storageParameters[crop];
  const target = open ? crateRoom.temperature : settings.temperature;
  const targetRH = open ? crateRoom.humidity : settings.humidity;
  const prevAir = state.air;
  state.air = approach(prevAir, target, hours, open ? 0.9 : 3);
  state.pulp = approach(state.pulp, (prevAir + state.air) / 2, hours, 8);

  const moistureTarget = saturationDensity(target) * targetRH / 100;
  state.vapour = approach(state.vapour, moistureTarget, hours, open ? 0.8 : 8);
  const capacity = saturationDensity(state.air);
  if (state.vapour > capacity) {
    state.condensate += state.vapour - capacity;
    state.vapour = capacity;
  } else {
    const evaporated = Math.min(capacity - state.vapour, state.condensate * -Math.expm1(-hours / 6));
    state.condensate -= evaporated;
    state.vapour += evaporated;
  }

  if (state.pulp < profile.chill) state.chillHours += hours;
  else state.chillHours = approach(state.chillHours, 0, hours, 48);
  state.quality = Math.max(0, state.quality - qualityLossRate(state, crop) * hours);
  const colourRate = 2.3 ** ((limit(state.pulp, -10, 45) - profile.reference) / 10) / profile.colourHours;
  state.colour = Math.min(1, state.colour + colourRate * hours * (crop === "cucumber" && ethylene ? 1.8 : 1));
  state.hours += hours;
}

function modelTimeRemaining(state, crop) {
  return Math.max(0, state.quality - qualityThreshold) / qualityLossRate(state, crop) / 24;
}

function readDht(state, sample) {
  const years = state.hours / 8760;
  const thermalDrift = Math.min(0.3, years * 0.3);
  const humidityDrift = Math.min(0.5, years * 0.5);
  return {
    temperature: roundTenth(state.air + Math.sin(sample * 9.73) * 0.32 + thermalDrift),
    humidity: roundTenth(limit(relativeHumidity(state) + Math.cos(sample * 7.17) * 1.5 + humidityDrift, 0, 100)),
  };
}

function tomatoController(readings, bands) {
  const { temperature, humidity, hours } = readings;
  bands.hot = temperature > (bands.hot ? 24.5 : 25);
  bands.warm = temperature > (bands.warm ? 14.5 : 15);
  bands.cold = temperature < (bands.cold ? 13 : 12.5);
  bands.dry = humidity < (bands.dry ? 86 : 85);
  bands.damp = humidity > (bands.damp ? 94 : 95);

  if (hours > 96) return { status: "sell", reason: "The batch passed the project's 96 h controller cutoff." };
  if (bands.hot) {
    const status = hours > 48 ? "sell" : "cool";
    const reason = status === "sell" ? "The heat alert is active past the project's 48 h cutoff."
      : "The heat alert is active within the first 48 h.";
    return { status, reason: reason + (temperature <= 25 ? " The alert clears at 24.5 °C." : "") };
  }
  if (bands.cold) return { status: "review", reason: "The air reading is below the mature-green target or still inside the cold return band." };
  if (bands.warm && temperature <= 15 && !bands.dry && !bands.damp && hours <= 48) {
    return { status: "review", reason: "The warm alert clears when the air reaches 14.5 °C." };
  }
  if (bands.warm || bands.dry || bands.damp || hours > 48) {
    return { status: "review", reason: "An air reading is outside the controller band or the batch passed 48 h." };
  }
  return { status: "monitor", reason: "The controller is within its monitoring band. See the published targets below." };
}
