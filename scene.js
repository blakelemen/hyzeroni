import * as THREE from "/vendor/three/three.module.js";

const FEET_TO_WORLD = 16 / 150;
const BASKET_Z = -8;
const INITIAL_VIEW = { yaw: 0, pitch: 1.08, distance: 25 };
const STAGE_IMAGES = {
  sleeping: "sleeping",
  dormant: "dormant",
  hungry: "hungry",
  awakened: "awakened",
  massive: "massive",
  legendary: "legendary",
};

export function createCourseScene(container) {
  const canvas = container.querySelector("#course-canvas");
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  } catch {
    container.classList.add("scene-unavailable");
    container.style.backgroundImage = 'url("/images/behemoth/sleeping.png")';
    return {
      setStage(imageName) {
        container.style.backgroundImage = `url("/images/behemoth/${STAGE_IMAGES[imageName]}.png")`;
      },
      setThrows() {},
    };
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#10211f");
  scene.fog = new THREE.Fog("#10211f", 38, 90);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);
  const target = new THREE.Vector3(0, 3.2, -2);
  const view = { ...INITIAL_VIEW };
  const textureLoader = new THREE.TextureLoader();
  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(54, 38),
    new THREE.MeshBasicMaterial({ color: "#ffffff", side: THREE.DoubleSide }),
  );
  backdrop.position.set(0, 14, -27);
  backdrop.renderOrder = -1;
  scene.add(backdrop);

  scene.add(new THREE.HemisphereLight("#d5f3d9", "#0b1718", 2.1));
  const moonlight = new THREE.DirectionalLight("#efffc6", 2.4);
  moonlight.position.set(-7, 16, 8);
  moonlight.castShadow = true;
  moonlight.shadow.mapSize.set(1024, 1024);
  scene.add(moonlight);

  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 30),
    new THREE.MeshStandardMaterial({
      color: "#174b48",
      roughness: 0.3,
      metalness: 0.22,
      transparent: true,
      opacity: 0.84,
    }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, -0.38, -1.5);
  water.receiveShadow = true;
  scene.add(water);

  const bank = new THREE.Mesh(
    new THREE.BoxGeometry(28, 1.2, 1.6),
    new THREE.MeshStandardMaterial({ color: "#355d3d", roughness: 0.92 }),
  );
  bank.position.set(0, -0.22, -9.4);
  bank.castShadow = true;
  bank.receiveShadow = true;
  scene.add(bank);

  const tee = new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 0.22, 1.8),
    new THREE.MeshStandardMaterial({ color: "#a4bd79", roughness: 0.82 }),
  );
  tee.position.set(0, -0.1, 8);
  tee.castShadow = true;
  tee.receiveShadow = true;
  scene.add(tee);
  addLabelMarker(scene, 0, 0.08, 8, 0xefffc6);

  const basket = createBasket();
  basket.position.set(0, 0, BASKET_Z);
  scene.add(basket);
  addBasketRings(scene);
  const ripples = [];
  addWaterDetails(scene, ripples);

  const landingGroup = new THREE.Group();
  scene.add(landingGroup);

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();
  updateCamera();

  let activePointer = null;
  let previousPointer = { x: 0, y: 0 };
  container.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button")) return;
    activePointer = event.pointerId;
    previousPointer = { x: event.clientX, y: event.clientY };
    container.setPointerCapture(event.pointerId);
  });
  container.addEventListener("pointermove", (event) => {
    if (event.pointerId !== activePointer) return;
    const deltaX = event.clientX - previousPointer.x;
    const deltaY = event.clientY - previousPointer.y;
    previousPointer = { x: event.clientX, y: event.clientY };
    view.yaw -= deltaX * 0.006;
    view.pitch = THREE.MathUtils.clamp(view.pitch + deltaY * 0.004, 0.48, 1.43);
    updateCamera();
  });
  const releasePointer = (event) => {
    if (event.pointerId === activePointer) activePointer = null;
  };
  container.addEventListener("pointerup", releasePointer);
  container.addEventListener("pointercancel", releasePointer);
  container.addEventListener("wheel", (event) => {
    event.preventDefault();
    view.distance = THREE.MathUtils.clamp(view.distance + event.deltaY * 0.018, 16, 42);
    updateCamera();
  }, { passive: false });
  container.querySelector("#scene-reset-button").addEventListener("click", () => {
    Object.assign(view, INITIAL_VIEW);
    updateCamera();
  });

  function resize() {
    const { width, height } = container.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function updateCamera() {
    const horizontal = view.distance * Math.sin(view.pitch);
    camera.position.set(
      target.x + horizontal * Math.sin(view.yaw),
      target.y + view.distance * Math.cos(view.pitch),
      target.z + horizontal * Math.cos(view.yaw),
    );
    camera.lookAt(target);
  }

  function setStage(imageName) {
    const image = STAGE_IMAGES[imageName];
    if (!image) return;
    textureLoader.load(`/images/behemoth/${image}.png`, (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.NearestFilter;
      texture.generateMipmaps = true;
      texture.needsUpdate = true;
      const previousTexture = backdrop.material.map;
      backdrop.material.map = texture;
      backdrop.material.needsUpdate = true;
      previousTexture?.dispose();
    });
  }

  function setThrows(entries) {
    clearGroup(landingGroup);
    entries.forEach((entry, index) => {
      const record = entry.throwRecord;
      const distance = record.competitiveScore.distanceToPin;
      const radius = Math.min(distance * FEET_TO_WORLD, 10.5);
      const angle = index * 2.399963229728653;
      const color = zoneColor(record.communityImpact.landingZone);
      const marker = new THREE.Group();
      marker.position.set(
        Math.cos(angle) * radius,
        -0.08,
        BASKET_Z + Math.sin(angle) * radius,
      );
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.25, 0.38, 28),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      marker.add(ring);
      const disc = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.2, 0.07, 20),
        new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.12 }),
      );
      disc.position.y = 0.03;
      disc.castShadow = true;
      marker.add(disc);
      landingGroup.add(marker);
    });
  }

  setStage("sleeping");
  renderer.setAnimationLoop((time) => {
    ripples.forEach(({ mesh, phase }) => {
      const pulse = 1 + Math.sin(time * 0.0014 + phase) * 0.06;
      mesh.scale.setScalar(pulse);
    });
    renderer.render(scene, camera);
  });

  return { setStage, setThrows };
}

function createBasket() {
  const group = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: "#ced9c2", metalness: 0.68, roughness: 0.3 });
  const gold = new THREE.MeshStandardMaterial({ color: "#edbd50", metalness: 0.55, roughness: 0.34 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.08, 2.5, 10), steel);
  pole.position.y = 1.25;
  pole.castShadow = true;
  group.add(pole);

  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.4, 0.12, 24), gold);
  top.position.y = 2.42;
  top.castShadow = true;
  group.add(top);
  const lowerTray = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.52, 0.1, 24), steel);
  lowerTray.position.y = 0.92;
  lowerTray.castShadow = true;
  group.add(lowerTray);

  const upperHoop = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.035, 8, 28), steel);
  upperHoop.rotation.x = Math.PI / 2;
  upperHoop.position.y = 1.62;
  group.add(upperHoop);
  const lowerHoop = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.035, 8, 28), steel);
  lowerHoop.rotation.x = Math.PI / 2;
  lowerHoop.position.y = 0.98;
  group.add(lowerHoop);
  for (let index = 0; index < 12; index += 1) {
    const angle = (index / 12) * Math.PI * 2;
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.64, 5), steel);
    chain.position.set(Math.cos(angle) * 0.46, 1.3, Math.sin(angle) * 0.46);
    chain.rotation.z = Math.cos(angle) * 0.12;
    chain.rotation.x = Math.sin(angle) * 0.12;
    group.add(chain);
  }
  return group;
}

function addBasketRings(scene) {
  [66, 33, 5].forEach((feet, index) => {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(feet * FEET_TO_WORLD - 0.035, feet * FEET_TO_WORLD, 96),
      new THREE.MeshBasicMaterial({
        color: index === 0 ? "#70b7a0" : index === 1 ? "#c2e481" : "#f0bf50",
        transparent: true,
        opacity: index === 0 ? 0.42 : 0.58,
        side: THREE.DoubleSide,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, -0.25 + index * 0.006, BASKET_Z);
    scene.add(ring);
  });
}

function addWaterDetails(scene, ripples) {
  const padMaterial = new THREE.MeshStandardMaterial({ color: "#65a34b", roughness: 0.68, side: THREE.DoubleSide });
  const pads = [
    [-8.1, -6.5, 0.85], [-5.7, -2.9, 0.64], [-9.2, 1.2, 0.52], [-6.4, 4.1, 0.9],
    [7.6, -7, 0.72], [5.4, -3.4, 0.95], [9.3, 0.8, 0.62], [6.9, 4.3, 0.82],
    [-2.4, -4.7, 0.55], [2.8, -5.3, 0.7], [-3.1, 2.4, 0.66], [3.7, 3.2, 0.5],
  ];
  for (const [x, z, radius] of pads) {
    const pad = new THREE.Mesh(new THREE.CircleGeometry(radius, 22, 0.45, Math.PI * 1.82), padMaterial);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(x, -0.22, z);
    pad.receiveShadow = true;
    scene.add(pad);
  }

  const rippleMaterial = new THREE.MeshBasicMaterial({ color: "#73d3c3", transparent: true, opacity: 0.28, side: THREE.DoubleSide });
  [[-3.4, -3], [4.1, 1.2], [-7.2, 5.4], [8, -1.2]].forEach(([x, z], index) => {
    const ripple = new THREE.Mesh(new THREE.RingGeometry(0.58, 0.63, 48), rippleMaterial);
    ripple.rotation.x = -Math.PI / 2;
    ripple.position.set(x, -0.2 + index * 0.003, z);
    scene.add(ripple);
    ripples.push({ mesh: ripple, phase: index * 1.7 });
  });

  const reedMaterial = new THREE.MeshStandardMaterial({ color: "#799a51", roughness: 0.8 });
  [[-10.2, -1], [10.5, 2.4], [-8.8, 7], [8.6, 7.4]].forEach(([x, z]) => {
    for (let index = -1; index <= 1; index += 1) {
      const reed = new THREE.Mesh(new THREE.ConeGeometry(0.12, 1.5 + Math.random() * 0.9, 6), reedMaterial);
      reed.position.set(x + index * 0.18, 0.43, z + Math.abs(index) * 0.12);
      reed.rotation.z = index * 0.12;
      reed.castShadow = true;
      scene.add(reed);
    }
  });
}

function addLabelMarker(scene, x, y, z, color) {
  const marker = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.12, 0.035, 20),
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.2 }),
  );
  marker.position.set(x, y, z);
  scene.add(marker);
}

function zoneColor(zone) {
  switch (zone) {
    case "parked": return "#f0bf50";
    case "circle-1": return "#c1fb69";
    case "circle-2": return "#74d8b2";
    case "fairway": return "#80a8cc";
    default: return "#f0785d";
  }
}

function clearGroup(group) {
  for (const child of [...group.children]) {
    group.remove(child);
    child.traverse((object) => {
      object.geometry?.dispose();
      if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose());
      else object.material?.dispose();
    });
  }
}
