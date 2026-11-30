"use strict";

const cropGuidance = {
  tomato: {
    name: "Tomato",
    temperature: [12.5, 15],
    humidity: [90, 95],
    storage: "UC Davis describes up to 14 days at 12.5 °C before ripening.",
    source: "https://postharvest.ucdavis.edu/produce-facts-sheets/tomato",
  },
  cucumber: {
    name: "Cucumber",
    temperature: [10, 12.5],
    humidity: [95, 95],
    storage: "Cucumbers are generally stored for less than 14 days. Keep them away from ethylene-producing crops such as ripening tomatoes.",
    source: "https://postharvest.ucdavis.edu/produce-facts-sheets/cucumber",
    examples: [
      { label: "At storage targets", temperature: 11, humidity: 95, hours: 24 },
      { label: "Cold storage exposure", temperature: 8, humidity: 95, hours: 72 },
      { label: "Warm and dry", temperature: 18, humidity: 80, hours: 48 },
    ],
  },
  mango: {
    name: "Mango",
    temperature: [13, 13],
    humidity: [90, 95],
    storage: "At 13 °C, UC Davis describes a potential 2–4 weeks in air, depending on cultivar and maturity.",
    source: "https://postharvest.ucdavis.edu/produce-facts-sheets/mango",
    examples: [
      { label: "At storage targets", temperature: 13, humidity: 92, hours: 24 },
      { label: "Below mature-green target", temperature: 10, humidity: 92, hours: 48 },
      { label: "Warm and dry", temperature: 22, humidity: 80, hours: 72 },
    ],
  },
};

function compareStorage(profile, { temperature, humidity }) {
  function position(value, [min, max]) {
    if (value < min) return "below";
    if (value > max) return "above";
    return "at";
  }
  function describe(label, relation, [min, max]) {
    if (relation === "at") return label + (min === max ? " matches the target." : " is within range.");
    return label + " is " + relation + " the published target.";
  }

  const temperaturePosition = position(temperature, profile.temperature);
  const humidityPosition = position(humidity, profile.humidity);
  return {
    matches: temperaturePosition === "at" && humidityPosition === "at",
    text: describe("Temperature", temperaturePosition, profile.temperature)
      + " " + describe("Humidity", humidityPosition, profile.humidity),
  };
}

function storageNote(crop, temperature) {
  if (crop === "tomato") {
    if (temperature < 10) return "Chilling injury can occur after more than two weeks below 10 °C, or after more than 6–8 days at 5 °C.";
    if (temperature > 25) return "Tomatoes ripened above 25 °C may soften and develop less red colour.";
    if (temperature >= 18 && temperature <= 21) return "18–21 °C is the standard ripening range, with 90–95% RH.";
  }
  if (crop === "cucumber" && temperature < 10) {
    return "Below 10 °C, chilling injury can occur after roughly one to three days of exposure, depending on the temperature and cultivar.";
  }
  if (crop === "mango" && temperature < 13) {
    return "Chilling sensitivity depends on cultivar, maturity, temperature and exposure. 10 °C is the target for partially ripe and ripe mangoes.";
  }
  return "";
}
