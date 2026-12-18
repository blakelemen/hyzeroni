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

  const tee = new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 0.22, 1.8),
    new THREE.MeshStandardMaterial({ color: "#a4bd79", roughness: 0.82 }),
  );
  tee.position.set(0, -0.1, 8);
  tee.castShadow = true;
  tee.receiveShadow = true;
  scene.add(tee);

  const basket = createBasket();
  basket.position.set(0, 0, BASKET_Z);
  scene.add(basket);
  addBasketRings(scene);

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

  setStage("sleeping");
  renderer.setAnimationLoop(() => renderer.render(scene, camera));

  return { setStage };
}

function createBasket() {
  const group = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: "#c7d0cd", metalness: 0.72, roughness: 0.27 });
  const yellow = new THREE.MeshStandardMaterial({ color: "#f2c51d", metalness: 0.24, roughness: 0.42 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 2.55, 12), steel);
  pole.position.y = 1.25;
  pole.castShadow = true;
  group.add(pole);

  const topBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.46, 0.46, 0.16, 40, 1, true),
    yellow,
  );
  topBand.position.y = 2.42;
  topBand.castShadow = true;
  group.add(topBand);

  const catcherTopY = 1.25;
  const catcherBottomY = 0.86;
  const catcherTopRadius = 0.55;
  const catcherBottomRadius = 0.5;
  addBasketHoop(group, catcherTopRadius, catcherTopY, 0.022, steel);
  addBasketHoop(group, 0.53, 1.04, 0.014, steel);
  addBasketHoop(group, catcherBottomRadius, catcherBottomY, 0.018, steel);

  // Open wire sides and radial floor spokes form the lower catching basket.
  const wallWires = 20;
  for (let index = 0; index < wallWires; index += 1) {
    const angle = (index / wallWires) * Math.PI * 2;
    const bottom = new THREE.Vector3(
      Math.cos(angle) * catcherBottomRadius,
      catcherBottomY,
      Math.sin(angle) * catcherBottomRadius,
    );
    const top = new THREE.Vector3(
      Math.cos(angle) * catcherTopRadius,
      catcherTopY,
      Math.sin(angle) * catcherTopRadius,
    );
    addBasketRod(group, bottom, top, steel, 0.009);
  }
  const floorSpokes = 24;
  for (let index = 0; index < floorSpokes; index += 1) {
    const angle = (index / floorSpokes) * Math.PI * 2;
    const inner = new THREE.Vector3(
      Math.cos(angle) * 0.045,
      catcherBottomY,
      Math.sin(angle) * 0.045,
    );
    const outer = new THREE.Vector3(
      Math.cos(angle) * catcherBottomRadius,
      catcherBottomY,
      Math.sin(angle) * catcherBottomRadius,
    );
    addBasketRod(group, inner, outer, steel, 0.008);
  }

  // Each chain starts at the underside of the band and funnels toward the post.
  const chainCount = 20;
  const linksPerChain = 18;
  const linkGeometry = new THREE.TorusGeometry(0.022, 0.0055, 5, 8);
  const chains = new THREE.InstancedMesh(linkGeometry, steel, chainCount * linksPerChain);
  const link = new THREE.Object3D();
  const linkNormal = new THREE.Vector3(0, 0, 1);
  const chainPoint = (angle, progress) => {
    const radius = THREE.MathUtils.lerp(0.445, 0.12, progress) +
      Math.sin(progress * Math.PI) * 0.045;
    return new THREE.Vector3(
      Math.cos(angle) * radius,
      THREE.MathUtils.lerp(2.34, 1.3, progress),
      Math.sin(angle) * radius,
    );
  };
  let linkIndex = 0;
  for (let chainIndex = 0; chainIndex < chainCount; chainIndex += 1) {
    const angle = (chainIndex / chainCount) * Math.PI * 2;
    for (let segment = 0; segment < linksPerChain; segment += 1) {
      const progress = segment / (linksPerChain - 1);
      const point = chainPoint(angle, progress);
      const tangent = chainPoint(angle, Math.min(1, progress + 0.01))
        .sub(chainPoint(angle, Math.max(0, progress - 0.01)))
        .normalize();
      link.position.copy(point);
      link.quaternion.setFromUnitVectors(linkNormal, tangent);
      if (segment % 2 === 1) {
        link.quaternion.premultiply(
          new THREE.Quaternion().setFromAxisAngle(tangent, Math.PI / 2),
        );
      }
      link.scale.set(1, 1.35, 1);
      link.updateMatrix();
      chains.setMatrixAt(linkIndex, link.matrix);
      linkIndex += 1;
    }
  }
  chains.instanceMatrix.needsUpdate = true;
  chains.castShadow = true;
  group.add(chains);
  return group;
}

function addBasketHoop(group, radius, height, thickness, material) {
  const hoop = new THREE.Mesh(
    new THREE.TorusGeometry(radius, thickness, 8, 32),
    material,
  );
  hoop.rotation.x = Math.PI / 2;
  hoop.position.y = height;
  group.add(hoop);
}

function addBasketRod(group, start, end, material, radius) {
  const direction = end.clone().sub(start);
  const rod = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, direction.length(), 6),
    material,
  );
  rod.position.copy(start).add(end).multiplyScalar(0.5);
  rod.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    direction.normalize(),
  );
  rod.castShadow = true;
  group.add(rod);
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

