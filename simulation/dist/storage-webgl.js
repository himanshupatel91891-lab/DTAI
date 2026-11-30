"use strict";

function createWebGLStorageModel(stage, canvas, context, onContextLost) {
  const T = window.StorageThree;
  const display = createStorageDisplay();
  if (!T || !display) return null;
  const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(32, 1, 0.1, 40);
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const events = new AbortController();
  const resources = new Set();
  const track = resource => (resources.add(resource), resource);
  const light = new T.DirectionalLight(0xffead5, 2.65);
  const rim = new T.DirectionalLight(0xc7e6ff, 1.6);
  const fill = new T.DirectionalLight(0xf1ffe9, 0.65);
  const cursor = new T.Vector3();
  const centre = new T.Vector3();
  const pointer = { id: null, x: 0, y: 0 };
  const home = { yaw: 0.29, pitch: 0.58, zoom: 1, x: 0, y: 0.75, z: 0 };
  const view = { ...home };
  const target = { ...home };
  const focus = {
    crate: { position: [-1.52, 1.22, 0.37], yaw: 0.27, pitch: 0.69, zoom: 1.65 },
    sensor: { position: [0.13, 1.04, 0.62], yaw: 0.14, pitch: 0.32, zoom: 2.15 },
    controller: { position: [1.64, 0.75, 0.17], yaw: 0.4, pitch: 0.47, zoom: 1.9 },
    screen: { position: [1.68, 1.02, 0.64], yaw: 0.13, pitch: 0.24, zoom: 2.22 },
  };
  const marker = document.createElement("span");
  marker.className = "model-marker";
  marker.setAttribute("aria-hidden", "true");
  canvas.className = "model-webgl";
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "3D storage monitor. Use arrow keys to orbit, plus and minus to zoom, and Home to reset.");
  let selected = null;
  let frame = null;
  let previousFrame = 0;
  let visible = true;
  let disposed = false;
  let current = null;
  let lastCrop = "";
  let lastColour = -1;
  let lid = null;
  let lidTarget = 0;
  let width = 0;
  let height = 0;
  let pixelRatio = 0;
  let pulse = null;
  let resizeObserver;

  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  light.position.set(-3.6, 6.4, 4.8);
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  Object.assign(light.shadow.camera, { left: -4.4, right: 4.4, top: 3.6, bottom: -3.6, near: 0.2, far: 16 });
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.normalBias = 0.021;
  light.shadow.bias = -0.00025;
  light.shadow.radius = 2;
  rim.position.set(2.9, 4, -4);
  fill.position.set(4.5, 2.6, 3.6);
  scene.add(light, rim, fill, new T.HemisphereLight(0xe7f1ef, 0x515445, 1.25));

  function noise(seed) {
    const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
    return value - Math.floor(value);
  }

  function makeTexture(width, height, paint, colour = false) {
    const bitmap = document.createElement("canvas");
    bitmap.width = width;
    bitmap.height = height;
    const ctx = bitmap.getContext("2d");
    paint(ctx, width, height);
    const texture = track(new T.CanvasTexture(bitmap));
    if (colour) texture.colorSpace = T.SRGBColorSpace;
    return texture;
  }

  // Reflections from a broad key, a strip light, and the ambient bench.
  const studio = makeTexture(512, 256, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#969e9b");
    sky.addColorStop(0.47, "#4f5a5b");
    sky.addColorStop(0.8, "#222a29");
    sky.addColorStop(1, "#33362f");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    ctx.shadowBlur = 18;
    for (const [x, y, w, h, color] of [[24, 41, 93, 34, "#fff2d6"], [194, 54, 106, 19, "#d4eeff"], [358, 74, 34, 74, "#edf5ed"]]) {
      ctx.shadowColor = color;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    }
  }, true);
  studio.mapping = T.EquirectangularReflectionMapping;
  const pmrem = new T.PMREMGenerator(renderer);
  const environment = track(pmrem.fromEquirectangular(studio));
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.64;
  pmrem.dispose();

  const grain = makeTexture(256, 256, (ctx, w, h) => {
    const pixels = ctx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const value = 128 + 34 * (noise(i + 1) - 0.5) + (i % 71 === 0 ? 23 : 0);
      pixels.data.set([value, value, value, 255], i * 4);
    }
    ctx.putImageData(pixels, 0, 0);
  });

  const standard = (color, roughness, metalness = 0, extra = {}) => track(
    new T.MeshStandardMaterial({ color, roughness, metalness, ...extra })
  );
  const matte = { bumpMap: grain, bumpScale: 0.009 };
  const shell = standard(0x475e49, 0.59, 0.02, matte);
  const rail = standard(0x667e62, 0.49, 0.02, matte);
  const trim = standard(0x304839, 0.62, 0.02, matte);
  const alloy = standard(0xa9b6ad, 0.28, 0.78, { bumpMap: grain, bumpScale: 0.004 });
  const black = standard(0x191e21, 0.48, 0.05, matte);
  const rubber = standard(0x181d1a, 0.8);
  const sensorShell = standard(0xe6e1ce, 0.54, 0.01, { bumpMap: grain, bumpScale: 0.003 });
  const board = standard(0x175a50, 0.47, 0.16, matte);
  const gold = standard(0xb89953, 0.3, 0.75);
  const silver = standard(0xc3c6b3, 0.33, 0.59);
  const ceramic = standard(0x998e74, 0.7);
  const leaf = standard(0x596c28, 0.63, 0, { side: T.DoubleSide });
  const leafRib = standard(0x829249, 0.65);
  const crate = new T.Group();
  const rig = new T.Group();
  scene.add(crate, rig);

  const batches = new Map();
  const rounded = new Map();
  const transform = new T.Object3D();
  function batch(parent, material, geometry, x = 0, y = 0, z = 0, rotation = 0, cast = true) {
    if (!batches.has(parent)) batches.set(parent, new Map());
    const set = batches.get(parent);
    const key = material.id + ":" + cast;
    if (!set.has(key)) set.set(key, { material, cast, geometries: [] });
    const item = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    item.rotateY(rotation);
    item.translate(x, y, z);
    set.get(key).geometries.push(item);
  }

  function box(parent, material, x, y, z, w, h, d, radius = 0.018, cast = true) {
    const key = [w, h, d, radius].join("/");
    if (!rounded.has(key)) rounded.set(key, track(new T.RoundedBoxGeometry(w, h, d, 1, Math.min(radius, w / 2, h / 2, d / 2))));
    batch(parent, material, rounded.get(key), x, y, z, 0, cast);
  }

  function tube(parent, material, points, radius, segments = 22) {
    const path = new T.CatmullRomCurve3(points.map(point => new T.Vector3(...point)));
    const geometry = new T.TubeGeometry(path, segments, radius, 6, false);
    batch(parent, material, geometry);
    geometry.dispose();
  }

  function finishBatches() {
    for (const [parent, set] of batches) for (const { material, geometries, cast } of set.values()) {
      const merged = track(T.mergeGeometries(geometries));
      const mesh = new T.Mesh(merged, material);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      parent.add(mesh);
      for (const item of geometries) item.dispose();
    }
    batches.clear();
    for (const geometry of rounded.values()) {
      geometry.dispose();
      resources.delete(geometry);
    }
    rounded.clear();
  }

  const floor = standard(0x303a37, 0.86, 0.03, { bumpMap: grain, bumpScale: 0.018 });
  box(scene, floor, 0.02, -0.14, 0.06, 6.03, 0.25, 3.24, 0.075, false);
  box(scene, trim, 0.02, -0.181, 0.06, 6.08, 0.064, 3.28, 0.03, false);

  const contact = makeTexture(128, 128, (ctx, w, h) => {
    const shade = ctx.createRadialGradient(w / 2, h / 2, 7, w / 2, h / 2, w / 2);
    shade.addColorStop(0, "rgba(0,0,0,.72)");
    shade.addColorStop(0.5, "rgba(0,0,0,.43)");
    shade.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
  });
  const shadowMaterial = track(new T.MeshBasicMaterial({ map: contact, transparent: true, opacity: 0.66, depthWrite: false }));
  for (const [x, z, w, d] of [[-1.48, 0, 3.85, 2.75], [0.19, 0.56, 0.9, 0.8], [1.66, 0.1, 2.2, 1.76]]) {
    const plane = new T.Mesh(track(new T.PlaneGeometry(w, d)), shadowMaterial);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(x, -0.01, z);
    scene.add(plane);
  }

  crate.position.x = -1.48;
  box(crate, trim, 0, 0.12, 0, 2.62, 0.22, 1.86, 0.055);
  box(crate, shell, 0, 0.36, 0, 2.49, 0.11, 1.72, 0.027);
  for (const z of [-0.91, 0.91]) {
    for (const y of [0.24, 0.43, 0.58, 0.76, 0.94, 1.08]) {
      box(crate, y === 1.08 ? rail : shell, 0, y, z, 2.65, y === 1.08 ? 0.12 : 0.066, 0.115, 0.024);
    }
    for (let i = -6; i <= 6; i++) {
      const x = i * 0.188;
      box(crate, i % 3 === 0 ? rail : shell, x, 0.72, z * 1.008, i % 3 === 0 ? 0.085 : 0.042, 0.68, 0.112, 0.016);
    }
    for (const x of [-1.275, 1.275]) box(crate, rail, x, 0.63, z, 0.17, 1.02, 0.16, 0.034);
  }
  for (const x of [-1.28, 1.28]) {
    for (const y of [0.25, 0.42, 0.58, 0.76, 0.94, 1.08]) {
      box(crate, y === 1.08 ? rail : shell, x, y, 0, 0.115, y === 1.08 ? 0.12 : 0.068, 1.83, 0.022);
    }
    for (let i = -4; i <= 4; i++) box(crate, shell, x, 0.72, i * 0.174, 0.105, 0.68, 0.05, 0.015);
  }
  for (const x of [-1.08, 1.08]) {
    for (const z of [-0.71, 0.71]) box(crate, rubber, x, 0.036, z, 0.4, 0.09, 0.25, 0.025);
    box(crate, alloy, x, 1.136, -0.91, 0.19, 0.07, 0.16, 0.019);
  }

  lid = new T.Group();
  lid.position.set(0, 1.155, -0.91);
  crate.add(lid);
  for (const x of [-1.26, 1.26]) box(lid, trim, x, 0.018, 0.91, 0.13, 0.105, 1.89, 0.027);
  for (const z of [0.012, 1.81]) box(lid, rail, 0, 0.02, z, 2.64, 0.104, 0.115, 0.025);
  for (const x of [-0.88, -0.44, 0, 0.44, 0.88]) box(lid, shell, x, 0.012, 0.91, 0.041, 0.052, 1.78, 0.015);
  for (const z of [0.46, 0.91, 1.36]) box(lid, shell, 0, 0.014, z, 2.48, 0.046, 0.045, 0.013);
  for (const x of [-1.08, 1.08]) box(lid, silver, x, 0.035, 0.036, 0.13, 0.039, 0.126, 0.012);
  box(lid, alloy, 0, 0.06, 1.84, 0.28, 0.062, 0.08, 0.017);

  function plate(parent, lines, x, y, z, width, height, colours) {
    const image = makeTexture(256, 80, (ctx, w, h) => {
      ctx.fillStyle = colours[0];
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = colours[1];
      ctx.globalAlpha = 0.5;
      ctx.strokeRect(5, 5, w - 10, h - 10);
      ctx.globalAlpha = 1;
      ctx.fillStyle = colours[1];
      ctx.font = "bold 23px monospace";
      ctx.fillText(lines[0], 13, 33, w - 26);
      ctx.font = "14px monospace";
      ctx.fillText(lines[1], 13, 57, w - 26);
    }, true);
    const material = standard(0xffffff, 0.69, 0, { map: image });
    const mesh = new T.Mesh(track(new T.PlaneGeometry(width, height)), material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
  }

  box(crate, trim, -0.65, 0.67, 0.972, 0.74, 0.23, 0.025, 0.018);
  plate(crate, ["STORAGE  /  01", "VENTED SAMPLE CRATE"], -0.65, 0.67, 0.988, 0.704, 0.2, ["#3d4e3e", "#e2e7cc"]);

  const stemGeometry = track(new T.CylinderGeometry(0.013, 0.02, 0.074, 7));
  const leafGeometry = track(new T.BufferGeometry());
  leafGeometry.setAttribute("position", new T.Float32BufferAttribute([
    0, 0.005, 0, 0.071, 0, 0.032, 0.072, 0.02, 0,
    0.071, 0, 0.032, 0.153, -0.044, -0.014, 0.072, 0.02, 0,
    0.153, -0.044, -0.014, 0.074, 0, -0.023, 0.072, 0.02, 0,
    0.074, 0, -0.023, 0, 0.005, 0, 0.072, 0.02, 0,
  ], 3));
  leafGeometry.setAttribute("uv", new T.Float32BufferAttribute(new Float32Array(24), 2));
  leafGeometry.computeVertexNormals();

  const profiles = {
    tomato: { columns: 4, rows: 3, x: 0.244, y: 0.213, z: 0.224, start: [0x819d39, 0x9ba549, 0x64872e, 0xa6ab57], end: [0xc2371c, 0xe46027, 0xb63122, 0xd94320] },
    cucumber: { columns: 2, rows: 4, x: 0.51, y: 0.126, z: 0.138, start: [0x3b642d, 0x577638, 0x386b37, 0x4a7437], end: [0xa19435, 0xb7a951, 0xb09935, 0xc4ab4c] },
    mango: { columns: 3, rows: 3, x: 0.34, y: 0.202, z: 0.217, start: [0x779746, 0x82a643, 0x7b8e37, 0x688c4c], end: [0xe3a137, 0xd18536, 0xe9ab3e, 0xc7842e] },
  };
  const produce = {};
  const uvColor = new T.Color();
  const tint = new T.Color();
  const from = new T.Color();
  const to = new T.Color();
  for (const [crop, spec] of Object.entries(profiles)) {
    const holder = new T.Group();
    holder.visible = false;
    const geometry = track(new T.SphereGeometry(1, 32, 22));
    const positions = geometry.attributes.position;
    const colors = [];
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
      const theta = Math.atan2(z, x);
      const mottling = Math.sin(x * 21 + y * 9) * Math.cos(z * 15 - y * 17);
      const fleck = noise(Math.round(x * 900) + Math.round(y * 1700) + Math.round(z * 3600));
      const wave = crop === "tomato" ? 1 + Math.cos(theta * 6 + y * 0.65) * (0.036 + Math.max(0, y) * 0.042)
        : crop === "cucumber" ? 1 + Math.cos(theta * 4 + y * 2) * 0.026 : 1 + 0.09 * x - 0.06 * y;
      const cucumberShoulder = crop === "cucumber" ? 1 + 0.34 * x * x : 1;
      const tip = crop === "mango" ? 0.17 * x * x - 0.06 : crop === "cucumber" ? 0.11 * (1 - x * x) : 0;
      const crease = crop === "tomato" ? 0.11 * Math.max(0, y) ** 19 : 0;
      positions.setXYZ(i, x * wave, y * wave * cucumberShoulder - crease - tip, z * wave * cucumberShoulder);
      const brightness = 0.81 + y * 0.1 + mottling * 0.03 + fleck * 0.075;
      uvColor.setRGB(brightness, brightness * (0.98 + 0.045 * x), brightness * 0.95);
      colors.push(uvColor.r, uvColor.g, uvColor.b);
    }
    geometry.computeVertexNormals();
    geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    const material = track(new T.MeshPhysicalMaterial({
      color: 0xffffff, vertexColors: true, roughness: crop === "cucumber" ? 0.48 : 0.38,
      clearcoat: 0.23, clearcoatRoughness: 0.38, bumpMap: grain, bumpScale: crop === "cucumber" ? 0.016 : 0.006,
    }));
    const secondLayer = crop === "tomato" ? 5 : crop === "mango" ? 2 : 0;
    const count = spec.columns * spec.rows + secondLayer;
    const fruit = track(new T.InstancedMesh(geometry, material, count));
    fruit.castShadow = true;
    fruit.receiveShadow = true;
    for (let i = 0; i < count; i++) {
      const upper = i >= spec.columns * spec.rows;
      const grid = upper ? i - spec.columns * spec.rows : i;
      const columns = upper ? (crop === "tomato" ? 3 : 2) : spec.columns;
      const row = Math.floor(grid / columns);
      const column = grid % columns;
      const scale = 0.88 + noise(i * 12 + 13) * 0.2;
      const x = (column - (columns - 1) / 2) * (upper ? 0.52 : 2.02 / spec.columns)
        + (noise(i + 1) - 0.5) * 0.1 + (upper ? 0.1 : 0);
      const z = (row - (upper ? 0.38 : (spec.rows - 1) / 2)) * (upper ? 0.54 : 1.54 / spec.rows)
        + (noise(i + 12) - 0.5) * 0.079;
      const y = 0.4 + spec.y * scale + (upper ? (crop === "tomato" ? 0.315 : 0.31) : 0) + noise(i * 6) * 0.025;
      transform.position.set(x, y, z);
      transform.rotation.set((noise(i + 6) - 0.5) * 0.17, (noise(i + 7) - 0.5) * (crop === "tomato" ? 6 : 0.87), (noise(i + 9) - 0.5) * 0.15);
      transform.scale.set(spec.x * scale, spec.y * scale, spec.z * scale);
      transform.updateMatrix();
      fruit.setMatrixAt(i, transform.matrix);
      if (crop === "tomato") {
        const top = y + spec.y * scale - 0.018;
        batch(holder, leafRib, stemGeometry, x, top + 0.023, z);
        for (let j = 0; j < 6; j++) batch(holder, leaf, leafGeometry, x, top, z, i * 1.2 + j * Math.PI / 3);
      }
    }
    holder.add(fruit);
    crate.add(holder);
    produce[crop] = { holder, fruit, spec };
  }

  const dropMaterial = track(new T.MeshPhysicalMaterial({
    color: 0xb6e0d6, roughness: 0.16, metalness: 0.18, clearcoat: 1, transparent: true, opacity: 0.58, depthWrite: false,
  }));
  const drops = track(new T.InstancedMesh(track(new T.SphereGeometry(1, 10, 7)), dropMaterial, 64));
  for (let i = 0; i < drops.count; i++) {
    const size = 0.007 + noise(i + 83) * 0.014;
    transform.position.set(-1.14 + noise(i + 91) * 2.28, 0.42 + (i % 4) * 0.15 + noise(i + 165) * 0.021, 0.963);
    transform.rotation.set(0, 0, 0);
    transform.scale.set(size, size * (1 + noise(i + 39) * 0.75), size * 0.58);
    transform.updateMatrix();
    drops.setMatrixAt(i, transform.matrix);
  }
  drops.computeBoundingSphere();
  drops.visible = false;
  crate.add(drops);

  const sensorX = 0.14, sensorZ = 0.65;
  box(rig, black, sensorX, 0.064, sensorZ, 0.52, 0.14, 0.45, 0.035);
  box(rig, alloy, sensorX, 0.49, sensorZ - 0.024, 0.067, 0.81, 0.074, 0.015);
  box(rig, black, sensorX, 0.89, sensorZ - 0.026, 0.19, 0.15, 0.125, 0.024);
  box(rig, sensorShell, sensorX, 1.021, sensorZ, 0.342, 0.388, 0.158, 0.032);
  box(rig, black, sensorX, 1.053, sensorZ + 0.079, 0.271, 0.264, 0.019, 0.013);
  for (let row = 0; row < 7; row++) {
    box(rig, sensorShell, sensorX, 0.923 + row * 0.043, sensorZ + 0.095, 0.279, 0.017, 0.02, 0.006);
  }
  for (const dx of [-0.11, -0.038, 0.038, 0.11]) {
    box(rig, sensorShell, sensorX + dx, 1.052, sensorZ + 0.096, 0.014, 0.269, 0.023, 0.005);
  }
  plate(rig, ["DHT22", "AIR / RH"], sensorX, 0.865, sensorZ + 0.081, 0.223, 0.065, ["#c9c9b7", "#293830"]);

  const boardX = 1.68;
  box(rig, rubber, boardX, 0.073, 0.04, 1.64, 0.17, 1.22, 0.052);
  box(rig, black, boardX, 0.315, -0.06, 1.49, 0.46, 0.92, 0.047);
  box(rig, alloy, boardX, 0.87, 0.46, 1.47, 1.06, 0.086, 0.041);
  box(rig, board, boardX, 0.857, 0.53, 1.39, 0.98, 0.08, 0.022);
  box(rig, black, boardX, 1.07, 0.611, 1.11, 0.56, 0.107, 0.037);
  const oled = track(new T.CanvasTexture(display.canvas));
  oled.colorSpace = T.SRGBColorSpace;
  const oledMaterial = track(new T.MeshBasicMaterial({ map: oled, toneMapped: false }));
  const screen = new T.Mesh(track(new T.PlaneGeometry(1.014, 0.495)), oledMaterial);
  screen.position.set(boardX, 1.066, 0.67);
  rig.add(screen);
  box(rig, alloy, boardX - 0.09, 0.611, 0.596, 0.43, 0.265, 0.071, 0.022);
  plate(rig, ["ESP32", "Wi-Fi / MCU"], boardX - 0.09, 0.61, 0.633, 0.38, 0.119, ["#b5bdb6", "#263b38"]);
  box(rig, black, boardX + 0.37, 0.61, 0.581, 0.164, 0.139, 0.029, 0.01);
  for (const x of [1.043, 2.317]) {
    box(rig, black, x, 0.814, 0.581, 0.052, 0.86, 0.05, 0.012);
    for (let i = 0; i < 16; i++) box(rig, gold, x, 0.423 + i * 0.052, 0.617, 0.036, 0.027, 0.016, 0.004, false);
    for (const y of [0.443, 1.27]) box(rig, silver, x + (x < 1.5 ? 0.06 : -0.06), y, 0.593, 0.041, 0.041, 0.018, 0.009);
  }

  for (let i = 0; i < 11; i++) {
    const x = boardX - 0.47 + (i % 6) * 0.14, y = i < 6 ? 0.42 : 0.765;
    box(rig, i % 3 ? ceramic : silver, x, y, 0.591, 0.06, 0.029, 0.021, 0.005, false);
    const side = i < 6 ? -1 : 1;
    box(rig, gold, x - 0.04, y - 0.033 * side, 0.578, 0.075, 0.006, 0.004, 0.002, false);
  }

  box(rig, alloy, boardX, 0.242, 0.506, 0.256, 0.113, 0.096, 0.024);
  box(rig, black, boardX, 0.244, 0.556, 0.197, 0.064, 0.009, 0.012);
  box(rig, black, 2.05, 0.195, 0.497, 0.21, 0.167, 0.15, 0.032);
  box(rig, standard(0xa56642, 0.38), 2.05, 0.199, 0.583, 0.142, 0.099, 0.035, 0.031);
  const ledMaterial = track(new T.MeshBasicMaterial({ color: 0x7ae3a9, toneMapped: false }));
  const led = new T.Mesh(track(new T.SphereGeometry(0.026, 12, 8)), ledMaterial);
  led.scale.z = 0.45;
  led.position.set(2.148, 0.699, 0.614);
  rig.add(led);

  for (const [i, color] of [0xac5743, 0xbea65d, 0x323a38].entries()) {
    const wire = standard(color, 0.46);
    const n = i * 0.037;
    tube(rig, wire, [
      [sensorX - 0.043 + n, 0.833, sensorZ + 0.006], [sensorX - 0.033 + n, 0.54, sensorZ + 0.088],
      [0.27 + n, 0.15, 0.876], [0.5 + n, 0.048, 1.13], [1.06 + n, 0.044, 1.15],
      [1.38 + n, 0.052, 0.93], [1.41 + n, 0.165, 0.545], [1.4 + n, 0.265, 0.51],
    ], 0.015, 38);
  }

  finishBatches();

  function draw(now) {
    frame = null;
    if (disposed || !visible) return;
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio || 1, w < 600 ? 1.35 : 1.6);
    if (w !== width || h !== height || ratio !== pixelRatio) {
      width = w;
      height = h;
      pixelRatio = ratio;
      renderer.setDrawingBufferSize(w, h, ratio);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    const amount = motion.matches ? 1 : 1 - Math.exp(-11 * Math.min(0.05, previousFrame ? (now - previousFrame) / 1000 : 0.017));
    previousFrame = now;
    let animating = false;
    for (const axis of Object.keys(view)) {
      const difference = target[axis] - view[axis];
      view[axis] += Math.abs(difference) < 0.0008 ? difference : difference * amount;
      animating ||= Math.abs(target[axis] - view[axis]) > 0.001;
    }
    const hinge = lidTarget - lid.rotation.x;
    if (hinge !== 0) {
      lid.rotation.x += Math.abs(hinge) < 0.001 ? hinge : hinge * amount;
      renderer.shadowMap.needsUpdate = true;
      animating ||= lid.rotation.x !== lidTarget;
    }
    const aspect = w / h;
    const openFraming = selected ? 0 : -lid.rotation.x / 1.76;
    const distance = (Math.max(7.9, 11.6 / aspect) + openFraming * 0.75) / view.zoom;
    const heightTarget = view.y + openFraming * 0.43;
    const ground = Math.cos(view.pitch) * distance;
    centre.set(view.x, heightTarget, view.z);
    camera.position.set(view.x + Math.sin(view.yaw) * ground, heightTarget + Math.sin(view.pitch) * distance, view.z + Math.cos(view.yaw) * ground);
    camera.lookAt(centre);
    camera.updateMatrixWorld();
    marker.hidden = selected === null;
    if (selected) {
      cursor.set(...focus[selected].position).project(camera);
      marker.hidden = Math.abs(cursor.x) > 0.87 || Math.abs(cursor.y) > 0.78 || cursor.z > 1;
      marker.style.transform = "translate(" + Math.round((cursor.x + 1) * w / 2) + "px," + Math.round((1 - cursor.y) * h / 2) + "px)";
    }
    ledMaterial.color.set(storageDisplayColours[current?.status ?? "monitor"]);
    if (current?.running && !motion.matches && !current.sensorFailed && Math.floor(now / 600) % 2) ledMaterial.color.multiplyScalar(0.31);
    renderer.render(scene, camera);
    if (animating) requestDraw();
    if (!pulse && current?.running && !motion.matches) pulse = setTimeout(() => { pulse = null; requestDraw(); }, 600);
  }

  function requestDraw() {
    if (!disposed && visible && frame === null) frame = requestAnimationFrame(draw);
  }

  function move(command) {
    if (command === "reset") {
      const nearestYaw = view.yaw + Math.atan2(Math.sin(home.yaw - view.yaw), Math.cos(home.yaw - view.yaw));
      Object.assign(target, home, { yaw: nearestYaw });
      selected = null;
    }
    if (command === "left") target.yaw -= 0.36;
    if (command === "right") target.yaw += 0.36;
    if (command === "up") target.pitch = Math.min(1.24, target.pitch + 0.14);
    if (command === "down") target.pitch = Math.max(0.14, target.pitch - 0.14);
    if (command === "in") target.zoom = Math.min(2.6, target.zoom * 1.17);
    if (command === "out") target.zoom = Math.max(0.7, target.zoom / 1.17);
    requestDraw();
  }

  const listen = (element, event, fn) => element.addEventListener(event, fn, { signal: events.signal });
  for (const button of stage.querySelectorAll("[data-view]")) listen(button, "click", () => move(button.dataset.view));
  function select(component) {
    selected = component;
    const { position: [x, y, z], yaw, pitch, zoom } = focus[component];
    const nearestYaw = view.yaw + Math.atan2(Math.sin(yaw - view.yaw), Math.cos(yaw - view.yaw));
    Object.assign(target, { x, y, z, yaw: nearestYaw, pitch, zoom });
    requestDraw();
  }
  listen(canvas, "keydown", event => {
    const command = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", "+": "in", "=": "in", "-": "out", Home: "reset" }[event.key];
    if (!command) return;
    event.preventDefault();
    move(command);
  });
  listen(canvas, "pointerdown", event => {
    if (pointer.id !== null || !event.isPrimary || event.button !== 0) return;
    pointer.id = event.pointerId;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  });
  listen(canvas, "pointermove", event => {
    if (event.pointerId !== pointer.id) return;
    target.yaw -= (event.clientX - pointer.x) * 0.009;
    target.pitch = Math.max(0.14, Math.min(1.24, target.pitch + (event.clientY - pointer.y) * 0.007));
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    requestDraw();
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) listen(canvas, event, () => { pointer.id = null; });
  listen(canvas, "webglcontextlost", event => {
    event.preventDefault();
    onContextLost();
  });
  listen(motion, "change", requestDraw);
  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(requestDraw);
    resizeObserver.observe(stage);
  } else {
    listen(window, "resize", requestDraw);
  }

  // Show the canvas after one successful draw, so the software preview covers setup.
  stage.prepend(canvas, marker);
  try {
    draw(performance.now());
  } catch {
    dispose();
    return null;
  }
  stage.dataset.renderer = "webgl";
  stage.dataset.renderState = "ready";

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    clearTimeout(pulse);
    events.abort();
    resizeObserver?.disconnect();
    light.shadow.dispose();
    for (const resource of resources) resource.dispose();
    renderer.dispose();
    if (!context.isContextLost()) renderer.forceContextLoss();
    canvas.remove();
    marker.remove();
  }

  return {
    select,
    setVisible(next) {
      visible = next;
      if (visible) requestDraw();
      else {
        cancelAnimationFrame(frame);
        clearTimeout(pulse);
        frame = null;
        pulse = null;
        previousFrame = 0;
      }
    },
    update(state) {
      const progress = Math.round(state.colour * 160) / 160;
      const cropChanged = state.crop !== lastCrop;
      if (cropChanged || progress !== lastColour) {
        for (const [crop, { holder, fruit, spec }] of Object.entries(produce)) {
          holder.visible = crop === state.crop;
          if (!holder.visible) continue;
          for (let i = 0; i < fruit.count; i++) {
            const index = i % spec.start.length;
            tint.copy(from.set(spec.start[index])).lerp(to.set(spec.end[index]), progress);
            fruit.setColorAt(i, tint);
          }
          fruit.instanceColor.needsUpdate = true;
        }
        lastCrop = state.crop;
        lastColour = progress;
        if (cropChanged) renderer.shadowMap.needsUpdate = true;
      }
      current = state;
      lidTarget = state.open ? -1.76 : 0;
      drops.visible = state.condensed;
      drops.count = state.condensed ? Math.min(64, 9 + Math.round(state.condensate * 150)) : 0;
      dropMaterial.opacity = 0.46 + Math.min(0.34, state.condensate * 0.64);
      if (display.update(state)) oled.needsUpdate = true;
      if (!state.running) {
        clearTimeout(pulse);
        pulse = null;
      }
      requestDraw();
    },
    dispose,
  };
}

