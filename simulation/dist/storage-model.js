"use strict";

const storageDisplayColours = { monitor: "#79f0c0", review: "#ffd47a", cool: "#8fc7ff", sell: "#ff9184" };
const storageDisplayActions = { monitor: "Continue monitoring", review: "Review storage", cool: "Check cold storage", sell: "Sell soon" };
const storageModelAssetBase = new URL(".", document.currentScript.src);

function createStorageDisplay() {
  const canvas = document.createElement("canvas");
  canvas.width = 360;
  canvas.height = 176;
  const lcd = canvas.getContext("2d");
  if (!lcd) return null;
  const numberFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
  let lcdKey = "";

  function update(state) {
    const { temperature, humidity, hours } = state.readings;
    const elapsed = state.hoursPreview ?? hours;
    const mode = state.sensorFailed ? "LAST READINGS" : state.hoursPreview != null ? "PREVIEW"
      : state.clockHeld ? "HELD" : state.running ? "RUNNING" : "PAUSED";
    const action = state.sensorFailed ? "Sensor error"
      : state.crop !== "tomato" && state.status === "monitor" ? "Within storage targets" : storageDisplayActions[state.status];
    const key = [state.crop, mode, temperature, humidity, elapsed, action].join("|");
    if (key === lcdKey) return false;
    lcdKey = key;

    const width = 180, height = 88;
    lcd.setTransform(2, 0, 0, 2, 0, 0);
    const glass = lcd.createLinearGradient(0, 0, 0, height);
    glass.addColorStop(0, "#111e1b");
    glass.addColorStop(1, "#07100e");
    lcd.fillStyle = glass;
    lcd.fillRect(0, 0, width, height);
    lcd.fillStyle = "rgba(255, 255, 255, 0.018)";
    for (let y = 0; y < height; y += 2) lcd.fillRect(0, y, width, 1);

    const format = n => numberFormat.format(n);
    lcd.fillStyle = "#eaf6f1";
    lcd.font = "bold 12px sans-serif";
    lcd.fillText(state.crop.toUpperCase(), 8, 16);
    lcd.textAlign = "right";
    lcd.fillStyle = "#b7c9c0";
    lcd.font = "bold 9px sans-serif";
    lcd.fillText(mode, width - 8, 16);
    lcd.textAlign = "left";
    lcd.fillStyle = "#b7c9c038";
    lcd.fillRect(8, 21, width - 16, 1);
    const readings = [["AIR °C", temperature], ["RH %", humidity], ["AGE h", elapsed]];
    readings.forEach(([label, value], index) => {
      const x = 8 + index * 58;
      lcd.fillStyle = "#b7c9c0";
      lcd.font = "bold 9px sans-serif";
      lcd.fillText(label, x, 34);
      lcd.fillStyle = "#f2fcf5";
      lcd.font = "bold 20px sans-serif";
      lcd.fillText(format(value), x, 55, 50);
    });
    lcd.fillStyle = "#b7c9c038";
    lcd.fillRect(8, 62, width - 16, 1);
    lcd.fillStyle = storageDisplayColours[state.status];
    lcd.beginPath();
    lcd.arc(11, 76, 2.7, 0, 2 * Math.PI);
    lcd.fill();
    lcd.font = "bold 12px sans-serif";
    lcd.fillText(action, 19, 80, width - 27);
    lcd.fillStyle = "rgba(190, 220, 255, 0.055)";
    lcd.beginPath();
    lcd.moveTo(0, 0);
    lcd.lineTo(58, 0);
    lcd.lineTo(18, height);
    lcd.lineTo(0, height);
    lcd.closePath();
    lcd.fill();
    return true;
  }

  return { canvas, context: lcd, update, invalidate: () => { lcdKey = ""; } };
}

const storageComponents = {
  crate: {
    title: "Batch & timer",
    anchor: [-1.35, 1.31, -0.15],
    description: "Load the crate and press the batch button. The ESP32 resets the harvest clock and starts counting elapsed hours.",
  },
  sensor: {
    title: "DHT22 sensor",
    anchor: [0.12, 1.43, 1.09],
    description: "The DHT22 samples air temperature and relative humidity near the produce. Keep it in shade and away from heat from the electronics.",
  },
  controller: {
    title: "ESP32 controller",
    anchor: [1.38, 1.53, -0.34],
    description: "The ESP32 reads the sensor and harvest timer, then checks the tomato decision rules. Cucumber and mango modes compare the air readings with their published storage targets.",
  },
  screen: {
    title: "OLED display",
    anchor: [1.48, 1.12, 0.43],
    description: "The display shows the same reading and alert as the simulator. A clock preview applies on release. During a sensor fault, the display holds the last valid air reading.",
  },
};

function createStorageModel(canvas) {
  const stage = canvas.parentElement;
  stage.dataset.renderer = "canvas";
  const fallback = createCanvasStorageModel(canvas);
  let current;
  let enhanced;
  let visible = true;
  let selectedComponent = null;
  const buttons = document.querySelectorAll("[data-component]");
  for (const button of buttons) {
    button.addEventListener("click", () => {
      selectedComponent = button.dataset.component;
      const { title, description } = storageComponents[selectedComponent];
      document.getElementById("component-title").textContent = title;
      document.getElementById("component-copy").textContent = description;
      for (const item of buttons) item.setAttribute("aria-pressed", String(item === button));
      fallback.select(selectedComponent);
      enhanced?.select(selectedComponent);
    });
  }

  function loadScript(name) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = new URL(name, storageModelAssetBase).href;
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }

  function restoreFallback() {
    enhanced?.dispose();
    enhanced = null;
    stage.dataset.renderer = "canvas";
    if (current) fallback.update(current);
  }

  async function enhance() {
    if (!window.WebGL2RenderingContext) return;
    const probe = document.createElement("canvas");
    const context = probe.getContext("webgl2", { alpha: true, antialias: true });
    if (!context) return;

    try {
      await Promise.all([loadScript("vendor/three.min.js"), loadScript("storage-webgl.js")]);
      enhanced = createWebGLStorageModel(stage, probe, context, restoreFallback);
      if (!enhanced) {
        context.getExtension("WEBGL_lose_context")?.loseContext();
        return;
      }
      if (current) enhanced.update(current);
      if (selectedComponent) enhanced.select(selectedComponent);
      enhanced.setVisible(visible);
    } catch {
      restoreFallback();
      context.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }

  if (typeof IntersectionObserver === "function") {
    let started = false;
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      enhanced?.setVisible(visible);
      if (visible && !started) {
        started = true;
        void enhance();
      }
    }, { rootMargin: "180px" });
    observer.observe(stage);
    window.addEventListener("pagehide", event => {
      if (!event.persisted) observer.disconnect();
    });
  } else {
    void enhance();
  }

  window.addEventListener("pagehide", event => {
    if (!event.persisted) enhanced?.dispose();
  });

  return {
    update(next) {
      current = next;
      fallback.update(next);
      enhanced?.update(next);
    },
  };
}

function createCanvasStorageModel(canvas) {
  const context = canvas.getContext("2d");
  const stage = canvas.parentElement;
  const display = context ? createStorageDisplay() : null;
  if (!context || !display) {
    stage.dataset.renderState = "unavailable";
    return { update() {}, select() {} };
  }

  const surface = display.canvas;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const initialView = { yaw: 0.24, pitch: 0.59, zoom: 1 };
  const cameraDistance = 9;
  const focusY = 0.75;
  const sceneCorners = [
    [[-2.52, -0.16], [0, 1.32], [-0.95, 0.84]],
    [[-0.14, 0.37], [0, 1.48], [0.74, 1.22]],
    [[0.62, 2.38], [0, 1.565], [-0.82, 0.54]],
  ].flatMap(([xs, ys, zs]) => xs.flatMap(x => ys.flatMap(y => zs.map(z => [x, y, z]))));
  const view = { ...initialView };
  const light = normalize([-0.42, 0.88, 0.5]);
  const fillLight = normalize([0.65, 0.15, 0.75]);
  const screen = [[0.91, 1.36, 0.408], [2.05, 1.36, 0.408], [2.05, 0.79, 0.408], [0.91, 0.79, 0.408]];
  const led = [1.62, 1.47, 0.415];
  const slatLevels = [0.28, 0.52, 0.76, 1.02];
  const slatHeight = 0.15;
  const frontSlat = 0.69;
  const slatDepth = 0.12;
  const partCentres = { crate: -1.34, sensor: 0.115, controller: 1.5 };
  const droplets = Array.from({ length: 30 }, (_, index) => ({
    x: -2.31 + hash(index * 5 + 2) * 1.95,
    y: slatLevels[index % slatLevels.length] + 0.029 + hash(index * 7 + 3) * 0.092,
    z: frontSlat + slatDepth + 0.006,
    radius: 0.011 + hash(index * 13 + 5) * 0.016,
  }));
  let state = { crop: "tomato", readings: { temperature: 12, humidity: 92, hours: 10 }, status: "monitor" };
  let selected = "crate";
  let drag = null;
  let frame = null;
  let blinkTimer = null;
  let colourStep = 0;
  let drawnCrop = "";
  let modelFaces;

  function normalize(vector) {
    const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;
    return [vector[0] / length, vector[1] / length, vector[2] / length];
  }

  function dot(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }

  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }

  function average(points) {
    return points.reduce((sum, point) => [sum[0] + point[0], sum[1] + point[1], sum[2] + point[2]], [0, 0, 0])
      .map(value => value / points.length);
  }

  function faceNormal(vertices) {
    const [a, b, c] = vertices;
    return normalize(cross(
      [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    ));
  }

  function hash(value) {
    const noise = Math.sin(value * 127.1 + 311.7) * 43758.5453;
    return noise - Math.floor(noise);
  }

  function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(maximum, value));
  }

  function geometryFor(crop, progress) {
    const faces = [];
    let part = "crate";
    let layer = "base";

    function push(vertices, colour, options = {}) {
      const normal = options.normal ?? faceNormal(vertices);
      const centre = options.centre ?? average(vertices);
      faces.push({
        vertices,
        centre,
        part,
        layer,
        plane: dot(normal, centre),
        base: colour,
        normal,
        spec: options.spec ?? 0.04,
        ao: options.ao ?? false,
        grain: options.grain ?? false,
      });
    }

    function box(x, y, z, width, height, depth, colour, options = {}) {
      const x1 = x + width, y1 = y + height, z1 = z + depth;
      const vertices = [[x, y, z], [x1, y, z], [x1, y1, z], [x, y1, z], [x, y, z1], [x1, y, z1], [x1, y1, z1], [x, y1, z1]];
      const sides = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 4, 7, 3], [1, 5, 6, 2], [3, 2, 6, 7], [0, 1, 5, 4]];
      const centre = [x + width / 2, y + height / 2, z + depth / 2];
      for (const [index, side] of sides.entries()) {
        const points = side.map(vertex => vertices[vertex]);
        let normal = faceNormal(points);
        const centroid = average(points);
        if (dot(normal, [centroid[0] - centre[0], centroid[1] - centre[1], centroid[2] - centre[2]]) < 0) {
          normal = normal.map(value => -value);
        }
        const jitter = options.seed === undefined ? 0 : (hash(options.seed * 7.3 + index * 2.7) - 0.5) * (options.jitter ?? 0);
        push(points, [colour[0], colour[1], clamp(colour[2] + jitter, 0, 100)], {
          normal,
          centre: centroid,
          spec: options.spec,
          grain: options.grain,
        });
      }
    }

    function fruit(cx, cy, cz, radii, hue, saturation, lightness, turn, seed) {
      const latitudes = 12, longitudes = 20;
      const cosine = Math.cos(turn), sine = Math.sin(turn);
      const rows = [];
      for (let i = 0; i <= latitudes; i++) {
        const latitude = Math.PI * i / latitudes;
        const row = [];
        for (let j = 0; j <= longitudes; j++) {
          const longitude = 2 * Math.PI * j / longitudes;
          const dx = radii[0] * Math.sin(latitude) * Math.cos(longitude);
          const dz = radii[2] * Math.sin(latitude) * Math.sin(longitude);
          row.push([
            cx + dx * cosine - dz * sine,
            cy + radii[1] * Math.cos(latitude),
            cz + dx * sine + dz * cosine,
          ]);
        }
        rows.push(row);
      }
      for (let i = 0; i < latitudes; i++) {
        for (let j = 0; j < longitudes; j++) {
          const vertices = [rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]];
          const centroid = average(vertices);
          const worldX = centroid[0] - cx, worldZ = centroid[2] - cz;
          const localX = (worldX * cosine + worldZ * sine) / radii[0] ** 2;
          const localZ = (-worldX * sine + worldZ * cosine) / radii[2] ** 2;
          const normal = normalize([localX * cosine - localZ * sine,
            (centroid[1] - cy) / radii[1] ** 2, localX * sine + localZ * cosine]);
          const patch = (hash(seed * 31 + i * 17 + j * 7) - 0.5) * 3.2;
          push(vertices, [hue + patch, saturation, lightness], { normal, centre: centroid, spec: 0.52, ao: true });
        }
      }
    }

    function calyx(cx, top, cz, turn) {
      const green = [100, 44, 33];
      for (let i = 0; i < 5; i++) {
        const angle = turn + i * 2 * Math.PI / 5;
        const direction = [Math.cos(angle), 0, Math.sin(angle)];
        const across = [-Math.sin(angle), 0, Math.cos(angle)];
        const base = [cx + direction[0] * 0.02, top, cz + direction[2] * 0.02];
        const left = [cx + direction[0] * 0.085 + across[0] * 0.055, top - 0.004, cz + direction[2] * 0.085 + across[2] * 0.055];
        const tip = [cx + direction[0] * 0.17, top - 0.014, cz + direction[2] * 0.17];
        const right = [cx + direction[0] * 0.085 - across[0] * 0.055, top - 0.004, cz + direction[2] * 0.085 - across[2] * 0.055];
        push([base, left, tip, right], green, { normal: [0, 1, 0], spec: 0.08 });
      }
      box(cx - 0.018, top - 0.004, cz - 0.018, 0.036, 0.058, 0.036, [92, 30, 22], { spec: 0.06 });
    }

    const wood = [31, 38, 46];
    box(-2.52, 0.04, -0.95, 2.36, 0.23, 1.79, [30, 26, 24], { spec: 0.03, grain: true, seed: 1, jitter: 4 });
    for (const [post, x] of [[0, -2.48], [1, -0.33]]) for (const [side, z] of [[0, -0.91], [1, 0.69]]) {
      layer = side === 0 ? "back" : "front";
      box(x, 0.23, z, 0.14, 1.0, 0.14, wood, { spec: 0.05, grain: true, seed: 3 + post * 2 + side, jitter: 5 });
    }
    for (const [level, y] of slatLevels.entries()) {
      for (const [side, z] of [-0.91, frontSlat].entries()) {
        layer = side === 0 ? "back" : "front";
        box(-2.48, y, z, 2.29, slatHeight, slatDepth, wood, { spec: 0.05, grain: true, seed: 20 + level * 4 + side, jitter: 6 });
      }
      for (const [side, x] of [[0, -2.48], [1, -0.32]]) {
        layer = side === 0 ? "left" : "right";
        box(x, y, -0.79, slatDepth, slatHeight, 1.48, wood, { spec: 0.05, grain: true, seed: 40 + level * 4 + side, jitter: 6 });
      }
      layer = "crateDetail";
      for (const x of [-2.4, -0.46]) {
        box(x, y + 0.06, 0.812, 0.028, 0.028, 0.008, [225, 8, 16], { spec: 0.2 });
      }
    }

    const bedY = 0.78;
    layer = "bed";
    box(-2.34, bedY - 0.08, -0.77, 2, 0.08, 1.44, [34, 28, 34], { grain: true });
    layer = "produce";
    const produce = {
      tomato: { radii: [0.26, 0.225, 0.23], hues: [80, 95, 72, 90], endpoint: 6, saturation: 52, light: 52, rows: 3, columns: 3 },
      cucumber: { radii: [0.4, 0.135, 0.13], hues: [117, 130, 105, 122], endpoint: 54, saturation: 45, light: 35, rows: 4, columns: 2 },
      mango: { radii: [0.29, 0.215, 0.19], hues: [87, 72, 96, 78], endpoint: 43, saturation: 52, light: 47, rows: 3, columns: 3 },
    }[crop];
    for (let row = 0; row < produce.rows; row++) {
      for (let column = 0; column < produce.columns; column++) {
        const index = row * produce.columns + column;
        const spreadX = produce.columns === 3 ? 0.65 : 0.94;
        const spreadZ = produce.rows === 4 ? 0.35 : 0.48;
        const x = (produce.columns === 3 ? -1.99 : -1.84) + column * spreadX + (hash(index * 3 + 1) - 0.5) * 0.05;
        const z = (produce.rows === 4 ? -0.585 : -0.535) + row * spreadZ + (hash(index * 5 + 2) - 0.5) * 0.024;
        const scale = 1 + (hash(index * 7 + 3) - 0.5) * 0.08;
        const turn = crop === "tomato" ? index * 0.83 : (hash(index * 11 + 4) - 0.5) * 0.38;
        const initial = produce.hues[index % 4];
        const hue = initial + (produce.endpoint - initial) * progress;
        const radii = produce.radii.map(radius => radius * scale);
        const y = bedY + radii[1];
        fruit(x, y, z, radii, hue, produce.saturation + progress * 18, produce.light + progress * 5, turn, index + 1);
        if (crop === "tomato") calyx(x, y + radii[1] + 0.002, z, turn);
      }
    }

    const stand = [235, 7, 15], redWire = [357, 52, 36], blackWire = [230, 7, 14], gold = [42, 68, 56];
    part = "wires";
    layer = "base";
    box(0.05, 0.025, 0.95, 1.39, 0.035, 0.055, blackWire, { spec: 0.16 });
    box(0.05, 0.025, 0.9, 1.39, 0.035, 0.022, redWire, { spec: 0.16 });
    box(1.39, 0.025, 0.0, 0.055, 0.035, 0.98, blackWire, { spec: 0.16 });
    box(1.335, 0.025, 0.0, 0.022, 0.035, 0.98, redWire, { spec: 0.16 });
    part = "sensor";
    box(-0.14, 0.035, 0.74, 0.51, 0.12, 0.48, stand, { spec: 0.2 });
    box(0.055, 0.15, 0.94, 0.12, 0.93, 0.12, stand, { spec: 0.2 });
    box(-0.05, 1.08, 0.89, 0.35, 0.4, 0.19, [44, 20, 90], { spec: 0.12 });
    layer = "sensorFace";
    box(-0.03, 1.13, 1.08, 0.31, 0.29, 0.006, [42, 12, 82], { spec: 0.08 });
    layer = "sensorDetail";
    for (let row = 0; row < 5; row++) {
      for (let column = 0; column < 4; column++) {
        box(-0.015 + column * 0.07, 1.15 + row * 0.052, 1.086, 0.03, 0.024, 0.005, [220, 8, 26], { spec: 0.08 });
      }
    }
    box(-0.03, 1.095, 1.08, 0.31, 0.022, 0.004, [40, 18, 70], { spec: 0.06 });

    part = "controller";
    layer = "base";
    box(0.62, 0.025, -0.65, 1.76, 0.15, 1.19, stand, { spec: 0.18 });
    box(0.79, 0.175, -0.82, 1.39, 1.36, 1.22, [216, 38, 29], { spec: 0.16 });
    layer = "controllerFace";
    box(1.18, 0.02, 0.54, 0.3, 0.16, 0.1, [210, 6, 64], { spec: 0.55 });
    for (const x of [0.86, 2.06]) {
      box(x, 0.24, 0.395, 0.055, 1.18, 0.022, [40, 10, 18], { spec: 0.12 });
      for (let pin = 0; pin < 12; pin++) {
        box(x + 0.005, 0.265 + pin * 0.095, 0.418, 0.045, 0.042, 0.012, gold, { spec: 0.5 });
      }
    }
    box(1.02, 0.3, 0.398, 0.55, 0.42, 0.018, [215, 8, 58], { spec: 0.38 });
    box(1.0, 0.21, 0.402, 0.09, 0.07, 0.018, [210, 7, 55], { spec: 0.3 });
    box(1.88, 0.21, 0.402, 0.09, 0.07, 0.018, [210, 7, 55], { spec: 0.3 });
    box(0.95, 1.47, 0.402, 0.2, 0.02, 0.008, gold, { spec: 0.4 });
    box(1.13, 1.42, 0.402, 0.02, 0.07, 0.008, gold, { spec: 0.4 });
    box(1.13, 1.42, 0.402, 0.22, 0.02, 0.008, gold, { spec: 0.4 });
    box(1.33, 1.47, 0.402, 0.02, 0.07, 0.008, gold, { spec: 0.4 });
    box(1.33, 1.47, 0.402, 0.24, 0.02, 0.008, gold, { spec: 0.4 });
    box(0.86, 0.72, 0.4, 1.24, 0.71, 0.004, [220, 10, 8], { spec: 0.3 });
    layer = "controllerTop";
    box(1.05, 1.535, -0.55, 0.5, 0.025, 0.4, [215, 8, 58], { spec: 0.4 });
    box(1.72, 1.535, -0.2, 0.22, 0.03, 0.18, [220, 6, 16], { spec: 0.15 });
    box(1.05, 1.535, 0.02, 0.12, 0.02, 0.1, [210, 6, 60], { spec: 0.3 });
    return faces;
  }

  function requestDraw() {
    if (frame === null && stage.dataset.renderer === "canvas" && stage.dataset.renderState !== "unavailable") frame = requestAnimationFrame(draw);
  }

  function draw() {
    frame = null;
    if (stage.dataset.renderer !== "canvas" || stage.dataset.renderState === "unavailable") return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const nextStep = Math.round((state.colour ?? 0) * 32);
    if (state.crop !== drawnCrop || nextStep !== colourStep) {
      colourStep = nextStep;
      drawnCrop = state.crop;
      modelFaces = geometryFor(drawnCrop, colourStep / 32);
    }
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const cosYaw = Math.cos(view.yaw), sinYaw = Math.sin(view.yaw);
    const cosPitch = Math.cos(view.pitch), sinPitch = Math.sin(view.pitch);
    const eye = [cosPitch * sinYaw, sinPitch, cosPitch * cosYaw];
    const camera = [cameraDistance * eye[0], focusY + cameraDistance * eye[1], cameraDistance * eye[2]];
    const screenVisible = camera[2] > screen[0][2];
    const half = normalize([light[0] + eye[0], light[1] + eye[1], light[2] + eye[2]]);

    function cameraSpace([x, y, z]) {
      const rotatedX = x * cosYaw - z * sinYaw;
      const rotatedZ = x * sinYaw + z * cosYaw;
      const offsetY = y - focusY;
      const depth = rotatedZ * cosPitch + offsetY * sinPitch;
      const perspective = cameraDistance / (cameraDistance - depth);
      return [rotatedX * perspective, (rotatedZ * sinPitch - offsetY * cosPitch) * perspective, depth];
    }

    const bounds = sceneCorners.map(cameraSpace);
    const xs = bounds.map(point => point[0]), ys = bounds.map(point => point[1]);
    const left = Math.min(...xs), right = Math.max(...xs);
    const top = Math.min(...ys), bottom = Math.max(...ys);
    const marginX = Math.max(14, width * 0.035);
    const marginTop = 51, marginBottom = 73;
    const scale = Math.min(Math.max(1, width - 2 * marginX) / (right - left),
      Math.max(1, height - marginTop - marginBottom) / (bottom - top)) * view.zoom;
    const centreX = width / 2 - (left + right) * scale / 2;
    const centreY = (height + marginTop - marginBottom) / 2 - (top + bottom) * scale / 2;

    function project(point) {
      const [x, y, depth] = cameraSpace(point);
      return [centreX + x * scale, centreY + y * scale, depth];
    }

    function path(points, close = false) {
      context.beginPath();
      context.moveTo(points[0][0], points[0][1]);
      for (const [x, y] of points.slice(1)) context.lineTo(x, y);
      if (close) context.closePath();
    }

    function shade(face) {
      const diffuse = Math.max(0, dot(face.normal, light));
      const bounce = Math.max(0, dot(face.normal, fillLight));
      const ambient = 0.31 + 0.62 * diffuse + 0.22 * bounce;
      const occlusion = face.ao ? 0.58 + 0.42 * (0.5 + 0.5 * face.normal[1]) : 1;
      const gloss = face.spec * Math.pow(Math.max(0, dot(face.normal, half)), 22);
      const lightness = clamp(face.base[2] * ambient * occlusion + gloss * 55, 2, 97);
      const saturation = clamp(face.base[1] * (0.88 + 0.12 * ambient), 0, 100);
      return `hsl(${face.base[0].toFixed(1)} ${saturation.toFixed(1)}% ${lightness.toFixed(1)}%)`;
    }

    function floorPatch(cx, cz, radiusX, radiusZ, paint) {
      const centre = project([cx, 0, cz]);
      const axisX = project([cx + radiusX, 0, cz]);
      const axisZ = project([cx, 0, cz + radiusZ]);
      context.save();
      context.transform(axisX[0] - centre[0], axisX[1] - centre[1], axisZ[0] - centre[0], axisZ[1] - centre[1], centre[0], centre[1]);
      paint();
      context.restore();
    }

    floorPatch(0, 0.15, 3.7, 2.9, () => {
      const pool = context.createRadialGradient(0, 0, 0, 0, 0, 1);
      pool.addColorStop(0, "rgba(219, 204, 245, 0.16)");
      pool.addColorStop(0.55, "rgba(199, 180, 232, 0.07)");
      pool.addColorStop(1, "rgba(199, 180, 232, 0)");
      context.fillStyle = pool;
      context.beginPath();
      context.arc(0, 0, 1, 0, 2 * Math.PI);
      context.fill();
    });

    context.strokeStyle = "rgba(205, 190, 230, 0.09)";
    context.lineWidth = 1;
    for (let i = -5; i <= 5; i++) {
      path([[i, 0, -4], [i, 0, 4]].map(project));
      context.stroke();
      path([[-5, 0, i * 0.8], [5, 0, i * 0.8]].map(project));
      context.stroke();
    }

    for (const [cx, cz, radiusX, radiusZ, strength] of [
      [-1.34, -0.05, 1.34, 1.06, 0.55],
      [-0.02, 0.9, 0.5, 0.44, 0.42],
      [1.4, -0.25, 0.96, 0.78, 0.5],
    ]) {
      floorPatch(cx, cz, radiusX, radiusZ, () => {
        const shadow = context.createRadialGradient(0, 0, 0, 0, 0, 1);
        shadow.addColorStop(0, `rgba(6, 4, 10, ${strength})`);
        shadow.addColorStop(0.6, `rgba(6, 4, 10, ${strength * 0.45})`);
        shadow.addColorStop(1, "rgba(6, 4, 10, 0)");
        context.fillStyle = shadow;
        context.beginPath();
        context.arc(0, 0, 1, 0, 2 * Math.PI);
        context.fill();
      });
    }

    const wet = state.condensed ? clamp(state.condensate / 0.35, 0, 1) : 0;
    const items = [];
    // The crate, sensor and controller occupy disjoint horizontal intervals.
    // Inside each assembly, draw across the separating planes before sorting individual faces.
    const order = { wires: Infinity };
    for (const [part, x] of Object.entries(partCentres)) order[part] = Math.abs(camera[0] - x);
    const layers = {
      base: 0,
      bed: 0,
      produce: 1,
      front: camera[2] > frontSlat ? 2 : -2,
      back: camera[2] < -0.79 ? 2 : -2,
      left: camera[0] < -2.36 ? 2 : -2,
      right: camera[0] > -0.32 ? 2 : -2,
      crateDetail: camera[2] > frontSlat + slatDepth ? 3 : -3,
      sensorFace: camera[2] > 1.08 ? 1 : -1,
      sensorDetail: camera[2] > 1.086 ? 2 : -2,
      controllerFace: screenVisible ? 1 : -1,
      controllerTop: 1,
    };
    for (const face of modelFaces) {
      if (dot(face.normal, camera) <= face.plane) continue;
      const points = face.vertices.map(project);
      items.push({ face, points, part: face.part, layer: face.layer, depth: cameraSpace(face.centre)[2] });
    }
    if (screenVisible) {
      const points = screen.map(project);
      items.push({ display: true, points, part: "controller", layer: "controllerFace", depth: cameraSpace(average(screen))[2] });
      const [x, y, depth] = project(led);
      items.push({ led: true, point: [x, y], part: "controller", layer: "controllerFace", depth });
    }
    if (wet > 0 && camera[2] > 0.83) {
      for (const droplet of droplets) {
        const [x, y, depth] = project([droplet.x, droplet.y, droplet.z]);
        items.push({ drop: true, point: [x, y], radius: droplet.radius, part: "crate", layer: "crateDetail", depth });
      }
    }
    items.sort((a, b) => (a.part === b.part
      ? layers[a.layer] - layers[b.layer]
      : order[b.part] - order[a.part]) || a.depth - b.depth);

    for (const item of items) {
      if (item.drop) {
        const radius = Math.max(1.1, scale * item.radius);
        context.beginPath();
        context.arc(item.point[0], item.point[1], radius, 0, 2 * Math.PI);
        context.fillStyle = `rgba(176, 218, 255, ${0.16 + wet * 0.34})`;
        context.fill();
        context.strokeStyle = `rgba(226, 244, 255, ${0.22 + wet * 0.5})`;
        context.lineWidth = 0.7;
        context.stroke();
        context.beginPath();
        context.arc(item.point[0] - radius * 0.3, item.point[1] - radius * 0.34, Math.max(0.4, radius * 0.26), 0, 2 * Math.PI);
        context.fillStyle = `rgba(255, 255, 255, ${0.34 + wet * 0.5})`;
        context.fill();
        continue;
      }
      if (item.display) {
        drawDisplay(project, item.points);
        continue;
      }
      if (item.led) {
        drawLed(...item.point);
        continue;
      }
      path(item.points, true);
      context.fillStyle = shade(item.face);
      context.fill();
      context.strokeStyle = context.fillStyle;
      context.lineWidth = 0.45;
      context.stroke();
      if (item.face.grain) drawGrain(item.points);
    }

    const vignette = context.createRadialGradient(width * 0.5, height * 0.44, Math.min(width, height) * 0.3, width * 0.5, height * 0.5, Math.max(width, height) * 0.78);
    vignette.addColorStop(0, "rgba(9, 6, 14, 0)");
    vignette.addColorStop(1, "rgba(9, 6, 14, 0.34)");
    context.fillStyle = vignette;
    context.fillRect(0, 0, width, height);

    if (state.open) {
      for (let i = 0; i < 4; i++) {
        const [x, y] = project([-2.02 + i * 0.46, 1.22, 0.15]);
        const lift = 38 + i * 7;
        context.beginPath();
        context.moveTo(x, y);
        context.bezierCurveTo(x + 9, y - lift * 0.38, x - 9, y - lift * 0.7, x + 4, y - lift);
        context.strokeStyle = "rgba(255, 198, 122, 0.48)";
        context.lineWidth = 1.4;
        context.stroke();
      }
      const [x, y] = project([-1.35, 1.72, 0.2]);
      const label = "CRATE OPEN";
      context.font = "600 11px system-ui";
      const labelWidth = context.measureText(label).width + 18;
      const left = clamp(x - labelWidth / 2, 8, width - labelWidth - 8);
      const top = clamp(y - 28, 33, height - 68);
      roundedRect(left, top, labelWidth, 19, 9.5);
      context.fillStyle = "rgba(22, 15, 32, 0.82)";
      context.fill();
      context.strokeStyle = "rgba(235, 224, 255, 0.3)";
      context.lineWidth = 1;
      context.stroke();
      context.fillStyle = "#efe6ff";
      context.textAlign = "center";
      context.fillText(label, left + labelWidth / 2, top + 13.5);
      context.textAlign = "start";
    }

    const [pinX, pinY] = project(storageComponents[selected].anchor);
    if (pinX < 12 || pinX > width - 12 || pinY < 12 || pinY > height - 12) return;
    context.beginPath();
    context.arc(pinX, pinY, 9, 0, 2 * Math.PI);
    context.fillStyle = "#563094";
    context.fill();
    context.strokeStyle = "#efe2ff";
    context.lineWidth = 2;
    context.stroke();
    context.beginPath();
    context.arc(pinX, pinY, 2.5, 0, 2 * Math.PI);
    context.fillStyle = "#efe2ff";
    context.fill();
  }

  function drawLed(x, y) {
    const ledOn = state.sensorFailed || (state.running && (reducedMotion.matches || Math.floor(Date.now() / 600) % 2 === 0));
    const colour = storageDisplayColours[state.status];
    const glow = context.createRadialGradient(x, y, 0, x, y, 15);
    glow.addColorStop(0, colour + (ledOn ? "99" : "20"));
    glow.addColorStop(1, colour + "00");
    context.fillStyle = glow;
    context.fillRect(x - 15, y - 15, 30, 30);
    context.beginPath();
    context.arc(x, y, 2.6, 0, 2 * Math.PI);
    context.fillStyle = colour + (ledOn ? "ff" : "65");
    context.fill();
  }

  function roundedRect(x, y, width, height, radius) {
    context.beginPath();
    if (typeof context.roundRect === "function") {
      context.roundRect(x, y, width, height, radius);
      return;
    }
    const corner = Math.min(radius, width / 2, height / 2);
    context.moveTo(x + corner, y);
    context.lineTo(x + width - corner, y);
    context.quadraticCurveTo(x + width, y, x + width, y + corner);
    context.lineTo(x + width, y + height - corner);
    context.quadraticCurveTo(x + width, y + height, x + width - corner, y + height);
    context.lineTo(x + corner, y + height);
    context.quadraticCurveTo(x, y + height, x, y + height - corner);
    context.lineTo(x, y + corner);
    context.quadraticCurveTo(x, y, x + corner, y);
    context.closePath();
  }

  function drawGrain(points) {
    const across = Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]);
    const down = Math.hypot(points[3][0] - points[0][0], points[3][1] - points[0][1]);
    const [a, b, c, d] = across >= down ? points : [points[0], points[3], points[2], points[1]];
    context.strokeStyle = "rgba(18, 11, 7, 0.2)";
    context.lineWidth = 0.8;
    for (const t of [0.31, 0.64]) {
      context.beginPath();
      context.moveTo(a[0] + (d[0] - a[0]) * t, a[1] + (d[1] - a[1]) * t);
      context.lineTo(b[0] + (c[0] - b[0]) * t, b[1] + (c[1] - b[1]) * t);
      context.stroke();
    }
  }

  function drawDisplay(project, corners) {
    display.update(state);
    const columns = 4, rows = 2;
    const tileWidth = surface.width / columns, tileHeight = surface.height / rows;
    const xs = screen[1][0] - screen[0][0], ys = screen[3][1] - screen[0][1];
    const grid = Array.from({ length: rows + 1 }, (_, row) =>
      Array.from({ length: columns + 1 }, (_, column) =>
        project([screen[0][0] + xs * column / columns, screen[0][1] + ys * row / rows, screen[0][2]])));

    function tile(origin, across, down, u, v, direction) {
      const a = (across[0] - origin[0]) / (tileWidth * direction);
      const b = (across[1] - origin[1]) / (tileWidth * direction);
      const c = (down[0] - origin[0]) / (tileHeight * direction);
      const d = (down[1] - origin[1]) / (tileHeight * direction);
      if (Math.abs(a * d - b * c) < 1e-8) return;
      // Overlap tile edges by a fraction of a pixel to cover antialiasing seams.
      const middle = average([origin, across, down]);
      const clip = [origin, across, down].map(([x, y]) => {
        const length = Math.hypot(x - middle[0], y - middle[1]) || 1;
        return [x + (x - middle[0]) * 0.6 / length, y + (y - middle[1]) * 0.6 / length];
      });
      context.save();
      context.beginPath();
      context.moveTo(...clip[0]);
      context.lineTo(...clip[1]);
      context.lineTo(...clip[2]);
      context.closePath();
      context.clip();
      context.transform(a, b, c, d, origin[0] - a * u - c * v, origin[1] - b * u - d * v);
      context.drawImage(surface, 0, 0);
      context.restore();
    }

    context.save();
    context.beginPath();
    context.moveTo(corners[0][0], corners[0][1]);
    for (const [x, y] of corners.slice(1)) context.lineTo(x, y);
    context.closePath();
    context.clip();
    context.fillStyle = "#070e19";
    context.fill();
    for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
      const upperLeft = grid[row][column], upperRight = grid[row][column + 1];
      const lowerLeft = grid[row + 1][column], lowerRight = grid[row + 1][column + 1];
      tile(upperLeft, upperRight, lowerLeft, column * tileWidth, row * tileHeight, 1);
      tile(lowerRight, lowerLeft, upperRight, (column + 1) * tileWidth, (row + 1) * tileHeight, -1);
    }
    context.restore();
    context.beginPath();
    context.moveTo(corners[0][0], corners[0][1]);
    for (const [x, y] of corners.slice(1)) context.lineTo(x, y);
    context.closePath();
    context.strokeStyle = "rgba(200, 225, 255, 0.22)";
    context.lineWidth = 1;
    context.stroke();
  }

  for (const button of document.querySelectorAll("[data-view]")) {
    button.addEventListener("click", () => {
      const command = button.dataset.view;
      if (command === "reset") Object.assign(view, initialView);
      if (command === "left") view.yaw -= 0.34;
      if (command === "right") view.yaw += 0.34;
      if (command === "in") view.zoom = Math.min(1.48, view.zoom + 0.16);
      if (command === "out") view.zoom = Math.max(0.68, view.zoom - 0.16);
      requestDraw();
    });
  }
  canvas.addEventListener("pointerdown", event => {
    if (drag || !event.isPrimary || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    view.yaw += (event.clientX - drag.x) * 0.012;
    view.pitch = Math.max(0.16, Math.min(1.15, view.pitch + (event.clientY - drag.y) * 0.009));
    drag.x = event.clientX;
    drag.y = event.clientY;
    requestDraw();
  });
  function endDrag(event) {
    if (drag?.id === event.pointerId) drag = null;
  }
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
    canvas.addEventListener(event, endDrag);
  }
  for (const element of [canvas, surface]) {
    element.addEventListener("contextlost", () => { stage.dataset.renderState = "unavailable"; });
    element.addEventListener("contextrestored", () => {
      if (context.isContextLost?.() || display.context.isContextLost?.()) return;
      stage.dataset.renderState = "ready";
      display.invalidate();
      requestDraw();
    });
  }
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(requestDraw).observe(stage);
  } else {
    window.addEventListener("resize", requestDraw);
  }
  requestDraw();

  function scheduleBlink() {
    if (blinkTimer !== null || stage.dataset.renderer !== "canvas" || reducedMotion.matches) return;
    blinkTimer = setTimeout(() => {
      blinkTimer = null;
      requestDraw();
      if (state.running) scheduleBlink();
    }, 600);
  }

  return {
    select(component) {
      selected = component;
      requestDraw();
    },
    update(next) {
      state = next;
      requestDraw();
      if (next.running) scheduleBlink();
      else if (blinkTimer !== null) {
        clearTimeout(blinkTimer);
        blinkTimer = null;
      }
    },
  };
}
