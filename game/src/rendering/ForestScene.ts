import * as THREE from 'three';
import { mats } from './materials';
import {
  createCharacter,
  createBoar,
  createDog,
  createSquirrel,
  createBeaver,
  type CharacterHandle,
} from './Character';
import type { GameState } from '../game/GameState';
import type { Tile, WorldData } from '../world/types';
import { getTile } from '../world/WorldGenerator';
import { addTerrainDetails } from './TerrainDetails';
import balance from '../../config/balance.json';

const CELL = 1.4;

export function tileToWorld(x: number, y: number): THREE.Vector3 {
  return new THREE.Vector3(x * CELL, 0, y * CELL);
}

function treeMesh(species: string, scale: number, rot: number): THREE.Group {
  const g = new THREE.Group();
  g.rotation.y = rot;
  g.scale.setScalar(scale);
  const trunkMat = species === 'birch' ? mats.birchTrunk : mats.trunk;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.4, 6), trunkMat);
  trunk.position.y = 0.7;
  trunk.castShadow = true;
  g.add(trunk);

  if (species === 'pine' || species === 'spruce') {
    const leaf = species === 'pine' ? mats.pine : mats.spruce;
    const tiers = species === 'spruce' ? 4 : 3;
    for (let i = 0; i < tiers; i++) {
      const r = (species === 'spruce' ? 0.85 : 0.95) - i * 0.18;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(r, 1.1, 7), leaf);
      cone.position.y = 1.2 + i * 0.55;
      cone.castShadow = true;
      g.add(cone);
    }
  } else {
    const leaf = species === 'birch' ? mats.birchLeaf : mats.oakLeaf;
    const crown = new THREE.Mesh(new THREE.SphereGeometry(species === 'oak' ? 0.95 : 0.75, 8, 6), leaf);
    crown.position.y = 1.85;
    crown.scale.y = 0.85;
    crown.castShadow = true;
    g.add(crown);
    if (species === 'oak') {
      const c2 = new THREE.Mesh(new THREE.SphereGeometry(0.55, 7, 5), leaf);
      c2.position.set(0.4, 1.6, -0.2);
      g.add(c2);
    }
  }
  return g;
}

/** Упавшие ели: несколько конусных деревьев лежат поперёк и перекрывают друг друга. */
function fallenSpruceMesh(scale: number, rot: number, salt = 0): THREE.Group {
  const g = new THREE.Group();
  g.rotation.y = rot;
  g.scale.setScalar(scale);
  const pile = [
    { x: -0.08, z: 0.02, yaw: 0.02, tilt: Math.PI / 2, s: 0.92 },
    { x: 0.22, z: 0.28, yaw: 0.22, tilt: Math.PI / 2 - 0.16, s: 0.78 },
    { x: -0.28, z: -0.24, yaw: -0.18, tilt: Math.PI / 2 + 0.12, s: 0.7 },
  ];
  pile.forEach((p, i) => {
    const tree = treeMesh('spruce', p.s, 0);
    tree.rotation.z = p.tilt;
    tree.rotation.y = p.yaw + ((salt + i) % 3) * 0.04;
    tree.position.set(p.x, 0.42 + i * 0.08, p.z);
    g.add(tree);
  });
  return g;
}

function bushMesh(v: number): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Mesh(
      new THREE.SphereGeometry(0.28 + v * 0.1, 6, 5),
      mats.bush,
    );
    s.position.set((i - 1) * 0.25, 0.25, (i % 2) * 0.15);
    s.castShadow = true;
    g.add(s);
  }
  return g;
}

/** Погрызенное бобрами дерево — скромный пенёк-карандаш без ярких маркеров */
function gnawMesh(scale = 0.85): THREE.Group {
  const g = new THREE.Group();
  g.scale.setScalar(scale);
  const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.55, 8), mats.trunk);
  stump.position.y = 0.28;
  stump.castShadow = true;
  g.add(stump);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 8), mats.birchTrunk);
  cone.position.y = 0.75;
  cone.castShadow = true;
  g.add(cone);
  const mark = new THREE.Mesh(
    new THREE.TorusGeometry(0.14, 0.025, 5, 10),
    new THREE.MeshStandardMaterial({ color: 0xa89060, roughness: 0.85 }),
  );
  mark.position.y = 0.7;
  mark.rotation.x = Math.PI / 2;
  g.add(mark);
  const chip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.03, 0.06), mats.birchTrunk);
  chip.position.set(0.22, 0.06, -0.08);
  g.add(chip);
  return g;
}

export class ForestScene {
  scene = new THREE.Scene();
  camera: THREE.OrthographicCamera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  ambient: THREE.AmbientLight;
  hemi: THREE.HemisphereLight;
  torch: THREE.SpotLight;
  torchHalo: THREE.PointLight;
  phoneLights: THREE.PointLight[] = [];
  lighterLight: THREE.PointLight;
  fireLight: THREE.PointLight;
  rainDrops: THREE.LineSegments | null = null;
  private rainGeo: THREE.BufferGeometry | null = null;
  private rainVel: Float32Array | null = null;
  private rainLen: Float32Array | null = null;
  moon: THREE.DirectionalLight;

  terrainGroup = new THREE.Group();
  propsGroup = new THREE.Group();
  actorsGroup = new THREE.Group();

  kolya: CharacterHandle;
  companions = new Map<number, CharacterHandle>();
  friend: CharacterHandle;
  campOwner: CharacterHandle | null = null;
  boarMeshes: THREE.Object3D[] = [];
  squirrelMeshes: THREE.Object3D[] = [];
  beaverMesh: THREE.Object3D | null = null;
  dogMeshes = new Map<number, THREE.Group>();
  gasPuffs: { mesh: THREE.Mesh; life: number }[] = [];
  tentMesh: THREE.Object3D | null = null;
  private discardedCan: THREE.Mesh | null = null;
  fireMesh: THREE.Object3D | null = null;
  horizonGroup = new THREE.Group();
  pathLine: THREE.Line | null = null;
  visOverlay: THREE.Mesh | null = null;
  private visCanvas: HTMLCanvasElement | null = null;
  private visTex: THREE.CanvasTexture | null = null;
  private photoFlies: { mesh: THREE.Object3D; t: number; from: THREE.Vector3; to: THREE.Vector3 }[] = [];

  zoom = 18;
  targetZoom = 18; // public for UI zoom controls
  camYaw = 0;
  private camBase = new THREE.Vector3(18, 22, 18);
  camOffset = new THREE.Vector3(18, 22, 18);
  ropeMesh: THREE.Object3D | null = null;
  barkFx: THREE.Sprite | null = null;
  waterTime = 0;
  waterMeshes: THREE.Mesh[] = [];
  crownFade: { mesh: THREE.Object3D; base: number }[] = [];

  private tileProps = new Map<string, THREE.Object3D>();
  private built = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    this.camera = new THREE.OrthographicCamera(
      (-this.zoom * aspect) / 2,
      (this.zoom * aspect) / 2,
      this.zoom / 2,
      -this.zoom / 2,
      0.1,
      500,
    );
    this.camera.position.copy(this.camOffset);
    this.camera.lookAt(0, 0, 0);

    this.scene.background = new THREE.Color(0x87a0c0);
    this.scene.fog = new THREE.FogExp2(0x87a0c0, 0.012);

    this.hemi = new THREE.HemisphereLight(0xb8d0ff, 0x3a4a2a, 0.55);
    this.scene.add(this.hemi);

    this.ambient = new THREE.AmbientLight(0xffffff, 0.35);
    this.scene.add(this.ambient);

    this.sun = new THREE.DirectionalLight(0xfff2d6, 1.35);
    this.sun.position.set(40, 60, 20);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -40;
    this.sun.shadow.camera.right = 40;
    this.sun.shadow.camera.top = 40;
    this.sun.shadow.camera.bottom = -40;
    this.sun.shadow.bias = -0.0002;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.moon = new THREE.DirectionalLight(0x6a7aaa, 0.15);
    this.moon.position.set(-30, 40, -20);
    this.scene.add(this.moon);

    this.torch = new THREE.SpotLight(0xffedc5, 0, 10, balance.torchHalfAngle, 0.35, 1.05);
    this.torch.castShadow = true;
    this.scene.add(this.torch);
    this.scene.add(this.torch.target);
    this.torchHalo = new THREE.PointLight(0xffc878, 0, 8, 1.8);
    this.scene.add(this.torchHalo);

    // Фонарики телефонов: Коля + до 6 спутников
    for (let i = 0; i < 7; i++) {
      const pl = new THREE.PointLight(0xc8d8ff, 0, balance.phoneLightRadius * CELL * 1.15, 2.2);
      this.scene.add(pl);
      this.phoneLights.push(pl);
    }

    this.lighterLight = new THREE.PointLight(0xffaa55, 0, balance.lighterRadius * CELL * 1.3, 2.4);
    this.scene.add(this.lighterLight);

    this.fireLight = new THREE.PointLight(0xff6a20, 0, 14, 1.5);
    this.scene.add(this.fireLight);

    // Дождь — редкие капли-полоски с неба
    {
      const count = 420;
      const positions = new Float32Array(count * 6); // 2 вершины на каплю
      const vel = new Float32Array(count);
      const len = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const x = (Math.random() - 0.5) * 52;
        const y = Math.random() * 24;
        const z = (Math.random() - 0.5) * 52;
        const L = 0.35 + Math.random() * 0.55;
        len[i] = L;
        vel[i] = 12 + Math.random() * 14;
        positions[i * 6] = x;
        positions[i * 6 + 1] = y;
        positions[i * 6 + 2] = z;
        positions[i * 6 + 3] = x;
        positions[i * 6 + 4] = y - L;
        positions[i * 6 + 5] = z;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.LineBasicMaterial({
        color: 0xb8d4e8,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      });
      this.rainGeo = geo;
      this.rainVel = vel;
      this.rainLen = len;
      this.rainDrops = new THREE.LineSegments(geo, mat);
      this.rainDrops.visible = false;
      this.rainDrops.frustumCulled = false;
      this.scene.add(this.rainDrops);
    }

    this.scene.add(this.terrainGroup, this.propsGroup, this.horizonGroup, this.actorsGroup);

    this.kolya = createCharacter({ color: 0xb9a176, label: 'КОЛЯ', hero: true });
    this.actorsGroup.add(this.kolya.root);

    this.friend = createCharacter({ color: 0x6a5a48, label: 'ГАРСИНГИ', look: 4 });
    this.actorsGroup.add(this.friend.root);

    // Оверлей видимости: тёмный круг вокруг Коли
    this.visCanvas = document.createElement('canvas');
    this.visCanvas.width = 512;
    this.visCanvas.height = 512;
    this.visTex = new THREE.CanvasTexture(this.visCanvas);
    const visMat = new THREE.MeshBasicMaterial({
      map: this.visTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.visOverlay = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), visMat);
    this.visOverlay.rotation.x = -Math.PI / 2;
    this.visOverlay.position.y = 0.08;
    this.visOverlay.renderOrder = 10;
    this.scene.add(this.visOverlay);
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    const aspect = w / Math.max(1, h);
    this.camera.left = (-this.zoom * aspect) / 2;
    this.camera.right = (this.zoom * aspect) / 2;
    this.camera.top = this.zoom / 2;
    this.camera.bottom = -this.zoom / 2;
    this.camera.updateProjectionMatrix();
  }

  setZoom(z: number) {
    this.targetZoom = THREE.MathUtils.clamp(z, 8, 36);
  }

  rotateCam(delta: number) {
    this.camYaw += delta;
    this.applyCamYaw();
  }

  resetCam() {
    this.camYaw = 0;
    this.applyCamYaw();
  }

  private applyCamYaw() {
    const c = Math.cos(this.camYaw);
    const s = Math.sin(this.camYaw);
    const b = this.camBase;
    this.camOffset.set(b.x * c - b.z * s, b.y, b.x * s + b.z * c);
  }

  private updateRopeMesh(g: GameState) {
    if (!g.ropeBridge) {
      if (this.ropeMesh) this.ropeMesh.visible = false;
      return;
    }
    const a = tileToWorld(g.ropeBridge.ax, g.ropeBridge.ay);
    const b = tileToWorld(g.ropeBridge.bx, g.ropeBridge.by);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    if (!this.ropeMesh) {
      const group = new THREE.Group();
      const rope = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.045, 1, 6),
        new THREE.MeshStandardMaterial({ color: 0xc4a574, roughness: 0.85 }),
      );
      rope.rotation.x = Math.PI / 2;
      rope.name = 'ropeSeg';
      group.add(rope);
      const postA = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.7, 5), mats.pole);
      postA.position.y = 0.35;
      postA.name = 'postA';
      const postB = postA.clone();
      postB.name = 'postB';
      group.add(postA, postB);
      this.ropeMesh = group;
      this.actorsGroup.add(group);
    }
    this.ropeMesh.visible = true;
    const mid = new THREE.Vector3((a.x + b.x) / 2, 0.55, (a.z + b.z) / 2);
    this.ropeMesh.position.copy(mid);
    this.ropeMesh.rotation.y = Math.atan2(dx, dz);
    const rope = this.ropeMesh.getObjectByName('ropeSeg') as THREE.Mesh;
    if (rope) rope.scale.set(1, len, 1);
    const postA = this.ropeMesh.getObjectByName('postA') as THREE.Object3D;
    const postB = this.ropeMesh.getObjectByName('postB') as THREE.Object3D;
    if (postA) postA.position.set(0, 0.35, -len / 2);
    if (postB) postB.position.set(0, 0.35, len / 2);
  }

  private showBarkFx(x: number, z: number, now: number) {
    if (!this.barkFx) {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 64;
      const ctx = c.getContext('2d')!;
      ctx.font = 'bold 36px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#1a1008';
      ctx.lineWidth = 6;
      ctx.strokeText('ТЯВ!', 64, 42);
      ctx.fillStyle = '#ffe8a0';
      ctx.fillText('ТЯВ!', 64, 42);
      const tex = new THREE.CanvasTexture(c);
      this.barkFx = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }),
      );
      this.barkFx.scale.set(1.4, 0.7, 1);
      this.barkFx.renderOrder = 1000;
      this.actorsGroup.add(this.barkFx);
    }
    this.barkFx.visible = true;
    this.barkFx.position.set(x, 1.1 + Math.sin(now / 80) * 0.05, z);
  }

  buildWorld(world: WorldData) {
    // Clear
    while (this.terrainGroup.children.length) this.terrainGroup.remove(this.terrainGroup.children[0]);
    while (this.propsGroup.children.length) this.propsGroup.remove(this.propsGroup.children[0]);
    while (this.horizonGroup.children.length) this.horizonGroup.remove(this.horizonGroup.children[0]);
    if (this.beaverMesh) {
      this.actorsGroup.remove(this.beaverMesh);
      this.beaverMesh = null;
    }
    for (const m of this.boarMeshes) this.actorsGroup.remove(m);
    this.boarMeshes = [];
    for (const m of this.squirrelMeshes) this.actorsGroup.remove(m);
    this.squirrelMeshes = [];
    this.tileProps.clear();
    this.waterMeshes = [];
    this.crownFade = [];
    this.built = true;
    this.buildHorizonForest(world);

    this.buildInstancedTerrain(world);
    this.buildProps(world);

    const gp = tileToWorld(world.meta.goal.x, world.meta.goal.y);
    this.friend.root.position.set(gp.x, 0, gp.z);

    const camp = tileToWorld(world.meta.camp.x, world.meta.camp.y);
    this.buildCampVisual(camp);
  }

  private buildInstancedTerrain(world: WorldData) {
    const N = world.meta.size;
    const kinds: Record<string, { mat: THREE.Material; positions: THREE.Vector3[] }> = {
      grass: { mat: mats.grass, positions: [] },
      grassDark: { mat: mats.grassDark, positions: [] },
      swamp: { mat: mats.swamp, positions: [] },
      swampDark: { mat: mats.swampDark, positions: [] },
      road: { mat: mats.road, positions: [] },
      roadMud: { mat: mats.roadMud, positions: [] },
      water: { mat: mats.water, positions: [] },
      river: { mat: mats.river, positions: [] },
    };

    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const t = world.tiles[y * N + x];
        const pos = tileToWorld(x, y);
        let key = 'grass';
        if (t.kind === 'road') key = t.v > 0.55 ? 'roadMud' : 'road';
        else if (t.kind === 'water') key = t.river ? 'river' : 'water';
        else if (t.kind === 'swamp') key = t.v > 0.4 ? 'swampDark' : 'swamp';
        else if (t.v > 0.62) key = 'grassDark';
        kinds[key].positions.push(pos);
      }
    }

    const plane = new THREE.PlaneGeometry(CELL * 1.02, CELL * 1.02);
    plane.rotateX(-Math.PI / 2);

    for (const { mat, positions } of Object.values(kinds)) {
      if (!positions.length) continue;
      const mesh = new THREE.InstancedMesh(plane, mat, positions.length);
      mesh.receiveShadow = true;
      const dummy = new THREE.Object3D();
      positions.forEach((p, i) => {
        dummy.position.copy(p);
        // Чуть выше травы/болота, чтобы синий читался в изометрии
        if (mat === mats.water || mat === mats.river) dummy.position.y = 0.04;
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      this.terrainGroup.add(mesh);
      if (mat === mats.water || mat === mats.river) this.waterMeshes.push(mesh as unknown as THREE.Mesh);
    }

    addTerrainDetails(this.terrainGroup, world, CELL);
  }

  private treeInstances: {
    trunks: THREE.InstancedMesh;
    leaves: THREE.InstancedMesh;
    keys: string[];
  }[] = [];

  private buildProps(world: WorldData) {
    const N = world.meta.size;
    // Instanced trees by species for performance
    const buckets: Record<string, { x: number; y: number; scale: number; rot: number }[]> = {
      pine: [],
      spruce: [],
      birch: [],
      oak: [],
    };
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const t = world.tiles[y * N + x];
        if (t.obj === 'tree' && t.species) {
          buckets[t.species].push({ x, y, scale: t.scale, rot: t.rot });
        } else if (t.obj && t.obj !== 'friend' && t.obj !== 'camp') {
          this.spawnProp(t);
        }
      }
    }

    this.treeInstances = [];
    for (const [species, list] of Object.entries(buckets)) {
      if (!list.length) continue;
      const proto = treeMesh(species, 1, 0);
      // Bake prototype into a single group geometry via simple placeholder cone+trunk instancing
      const trunkGeo = new THREE.CylinderGeometry(0.08, 0.12, 1.4, 5);
      const leafGeo =
        species === 'pine' || species === 'spruce'
          ? new THREE.ConeGeometry(0.9, 2.2, 6)
          : new THREE.SphereGeometry(0.8, 7, 5);
      const trunkMat = species === 'birch' ? mats.birchTrunk : mats.trunk;
      const leafMat =
        species === 'pine'
          ? mats.pine
          : species === 'spruce'
            ? mats.spruce
            : species === 'birch'
              ? mats.birchLeaf
              : mats.oakLeaf;

      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
      const leaves = new THREE.InstancedMesh(leafGeo, leafMat, list.length);
      trunks.castShadow = true;
      leaves.castShadow = true;
      const dummy = new THREE.Object3D();
      const keys: string[] = [];
      list.forEach((item, i) => {
        const pos = tileToWorld(item.x, item.y);
        dummy.position.set(pos.x, 0.7 * item.scale, pos.z);
        dummy.scale.setScalar(item.scale);
        dummy.rotation.y = item.rot;
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);
        dummy.position.y = (species === 'pine' || species === 'spruce' ? 1.9 : 1.85) * item.scale;
        dummy.scale.setScalar(item.scale);
        dummy.updateMatrix();
        leaves.setMatrixAt(i, dummy.matrix);
        keys.push(`${item.x},${item.y}`);
      });
      trunks.instanceMatrix.needsUpdate = true;
      leaves.instanceMatrix.needsUpdate = true;
      this.propsGroup.add(trunks, leaves);
      this.treeInstances.push({ trunks, leaves, keys });
      void proto;
    }
  }

  private spawnProp(t: Tile) {
    const key = `${t.x},${t.y}`;
    const old = this.tileProps.get(key);
    if (old) {
      this.propsGroup.remove(old);
      this.tileProps.delete(key);
    }
    if (!t.obj || t.cleared) return;
    const pos = tileToWorld(t.x, t.y);
    let mesh: THREE.Object3D | null = null;

    switch (t.obj) {
      case 'tree':
        mesh = treeMesh(t.species || 'pine', t.scale, t.rot);
        this.crownFade.push({ mesh, base: 1 });
        break;
      case 'bush':
        mesh = bushMesh(t.v);
        break;
      case 'fern': {
        mesh = new THREE.Group();
        for (let i = 0; i < 4; i++) {
          const f = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.6), mats.fern);
          f.position.set((i - 1.5) * 0.12, 0.3, (i % 2) * 0.1);
          f.rotation.y = i * 0.7;
          (mesh as THREE.Group).add(f);
        }
        break;
      }
      case 'mushroom': {
        mesh = new THREE.Group();
        // Кластер из 2–3 грибов, чтобы было видно и съедание заметно
        const spots = [
          [0, 0],
          [0.18, 0.1],
          [-0.14, 0.12],
        ] as const;
        for (const [ox, oz] of spots) {
          const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.28, 6), mats.birchTrunk);
          stem.position.set(ox, 0.14, oz);
          const cap = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), mats.mushroom);
          cap.position.set(ox, 0.3, oz);
          cap.scale.y = 0.45;
          mesh.add(stem, cap);
        }
        break;
      }
      case 'gnaw':
        mesh = gnawMesh(t.scale > 0.5 ? t.scale : 0.85);
        break;
      case 'log': {
        if (t.species === 'spruce') {
          mesh = fallenSpruceMesh(t.scale > 0.5 ? t.scale : 1, t.rot, t.x * 3 + t.y);
        } else {
          mesh = new THREE.Group();
          const log = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 2.2, 8), mats.log);
          log.rotation.z = Math.PI / 2;
          log.rotation.y = 0.4;
          log.position.y = 0.2;
          log.castShadow = true;
          mesh.add(log);
        }
        break;
      }
      case 'dam': {
        // Бобровая плотина: перекрытие из жердей + грязевой вал + хатка
        mesh = new THREE.Group();
        const mud = new THREE.Mesh(
          new THREE.BoxGeometry(2.6, 0.45, 1.1),
          new THREE.MeshStandardMaterial({ color: 0x4a3a28, roughness: 0.95 }),
        );
        mud.position.set(0, 0.22, 0);
        mud.castShadow = true;
        mesh.add(mud);
        for (let i = 0; i < 9; i++) {
          const stick = new THREE.Mesh(
            new THREE.CylinderGeometry(0.05, 0.07, 2.4 + (i % 3) * 0.15, 5),
            mats.log,
          );
          stick.rotation.z = Math.PI / 2;
          stick.rotation.y = (i - 4) * 0.04;
          stick.position.set(0, 0.35 + (i % 2) * 0.12, (i - 4) * 0.12);
          stick.castShadow = true;
          mesh.add(stick);
        }
        // Перекрёстные ветки
        for (let i = 0; i < 4; i++) {
          const cross = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.6, 4), mats.pole);
          cross.rotation.set(0.3, 0, Math.PI / 2 + (i - 1.5) * 0.15);
          cross.position.set((i - 1.5) * 0.35, 0.55, 0.05);
          mesh.add(cross);
        }
        const lodge = new THREE.Mesh(
          new THREE.SphereGeometry(0.55, 8, 6),
          new THREE.MeshStandardMaterial({ color: 0x3a2e22, roughness: 0.92 }),
        );
        lodge.position.set(-0.9, 0.45, 0.35);
        lodge.scale.set(1.1, 0.75, 1);
        lodge.castShadow = true;
        mesh.add(lodge);
        break;
      }
      case 'rock': {
        mesh = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.25 + t.v * 0.15, 0),
          new THREE.MeshStandardMaterial({ color: 0x6a6a62, roughness: 0.9 }),
        );
        mesh.position.y = 0.15;
        break;
      }
      case 'stump': {
        mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.35, 8), mats.trunk);
        mesh.position.y = 0.17;
        break;
      }
      case 'shelter': {
        mesh = new THREE.Group();
        const roof = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 1.6), mats.tent);
        roof.position.set(0, 1.3, 0);
        roof.rotation.x = -0.2;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.4, 5), mats.trunk);
        pole.position.set(-0.9, 0.7, 0);
        mesh.add(roof, pole);
        break;
      }
      case 'frame': {
        // Остов палатки — жерди
        mesh = new THREE.Group();
        const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.6, 5), mats.pole);
        p1.position.set(-0.45, 0.8, 0);
        p1.rotation.z = 0.35;
        const p2 = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.6, 5), mats.pole);
        p2.position.set(0.45, 0.8, 0);
        p2.rotation.z = -0.35;
        const cross = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.1, 5), mats.pole);
        cross.rotation.z = Math.PI / 2;
        cross.position.set(0, 1.35, 0);
        mesh.add(p1, p2, cross);
        break;
      }
      default:
        break;
    }

    if (mesh) {
      mesh.position.set(pos.x, 0, pos.z);
      mesh.visible = false; // revealed by sight
      this.propsGroup.add(mesh);
      this.tileProps.set(key, mesh);
    }
  }

  private buildCampVisual(camp: THREE.Vector3) {
    const firepit = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.55, 0.15, 10), mats.log);
    firepit.position.set(camp.x + 0.8, 0.05, camp.z);
    this.propsGroup.add(firepit);
    if (!this.campOwner) {
      this.campOwner = createCharacter({ color: 0x7a6a4a, label: 'ГЛАВАРЬ', scale: 0.95 });
      // Кривая лопата
      const shovel = new THREE.Group();
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 1.1, 5), mats.pole);
      shaft.position.y = 0.55;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.04), mats.shovel);
      blade.position.set(0.02, 0.05, 0);
      blade.rotation.z = 0.35;
      shovel.add(shaft, blade);
      shovel.position.set(0.42, 0.7, 0.15);
      shovel.rotation.z = -0.4;
      this.campOwner.rightArm.add(shovel);
      this.actorsGroup.add(this.campOwner.root);
    }
    this.campOwner.root.position.set(camp.x - 0.6, 0, camp.z + 0.4);
  }

  refreshProp(t: Tile) {
    if (t.cleared) {
      const key = `${t.x},${t.y}`;
      for (const { trunks, leaves, keys } of this.treeInstances) {
        const index = keys.indexOf(key);
        if (index < 0) continue;
        const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
        for (const mesh of [trunks, leaves]) {
          mesh.setMatrixAt(index, hidden);
          mesh.instanceMatrix.needsUpdate = true;
        }
        break;
      }
    }
    this.spawnProp(t);
  }

  /** Погрыз после фото улетает к Коле и с клетки пропадает */
  flyPhotoToKolya(tile: Tile, kolyaWorld: THREE.Vector3) {
    const key = `${tile.x},${tile.y}`;
    const existing = this.tileProps.get(key);
    const mesh = existing ? existing.clone(true) : gnawMesh(0.9);
    if (existing) {
      this.propsGroup.remove(existing);
      this.tileProps.delete(key);
    }
    tile.obj = null;
    tile.cleared = true;
    tile.photo = true;

    const from = tileToWorld(tile.x, tile.y);
    mesh.position.set(from.x, 0.4, from.z);
    this.actorsGroup.add(mesh);
    this.photoFlies.push({
      mesh,
      t: 0,
      from: new THREE.Vector3(from.x, 0.4, from.z),
      to: kolyaWorld.clone().add(new THREE.Vector3(0, 1.2, 0)),
    });
  }

  /** Лес за краем карты — плотная стена до горизонта */
  private buildHorizonForest(world: WorldData) {
    const N = world.meta.size;
    const rng = (n: number) => {
      const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return x - Math.floor(x);
    };
    const positions: THREE.Vector3[] = [];
    const margin = 36;
    for (let i = 0; i < 2200; i++) {
      let x = 0;
      let y = 0;
      const edge = Math.floor(rng(i + 1) * 4);
      if (edge === 0) {
        x = rng(i + 2) * N;
        y = -1 - rng(i + 3) * margin;
      } else if (edge === 1) {
        x = rng(i + 4) * N;
        y = N + 1 + rng(i + 5) * margin;
      } else if (edge === 2) {
        x = -1 - rng(i + 6) * margin;
        y = rng(i + 7) * N;
      } else {
        x = N + 1 + rng(i + 8) * margin;
        y = rng(i + 9) * N;
      }
      positions.push(tileToWorld(x, y));
    }
    const trunkGeo = new THREE.CylinderGeometry(0.1, 0.14, 1.6, 5);
    const leafGeo = new THREE.ConeGeometry(1.0, 2.4, 6);
    const trunks = new THREE.InstancedMesh(trunkGeo, mats.trunk, positions.length);
    const leaves = new THREE.InstancedMesh(leafGeo, mats.pine, positions.length);
    const dummy = new THREE.Object3D();
    positions.forEach((p, i) => {
      const s = 0.85 + rng(i + 20) * 0.7;
      dummy.position.set(p.x, 0.8 * s, p.z);
      dummy.scale.setScalar(s);
      dummy.rotation.y = rng(i + 30) * Math.PI * 2;
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      dummy.position.y = 2.0 * s;
      dummy.updateMatrix();
      leaves.setMatrixAt(i, dummy.matrix);
    });
    trunks.instanceMatrix.needsUpdate = true;
    leaves.instanceMatrix.needsUpdate = true;
    this.horizonGroup.add(trunks, leaves);

    // Ground skirt beyond map
    const skirt = new THREE.Mesh(
      new THREE.PlaneGeometry((N + margin * 2) * CELL, (N + margin * 2) * CELL),
      mats.grassDark,
    );
    skirt.rotation.x = -Math.PI / 2;
    skirt.position.set(((N - 1) * CELL) / 2, -0.02, ((N - 1) * CELL) / 2);
    skirt.receiveShadow = true;
    this.horizonGroup.add(skirt);
  }

  private updateVisibilityOverlay(g: GameState, kolyaPos: THREE.Vector3) {
    if (!this.visOverlay || !this.visCanvas || !this.visTex) return;
    const dark = g.darkness();
    const worldR = Math.max(balance.visibilityDay * CELL * 1.6, this.camera.right * 1.8, this.zoom);
    this.visOverlay.scale.set(worldR * 2, worldR * 2, 1);
    this.visOverlay.position.set(kolyaPos.x, 0.12, kolyaPos.z);

    const ctx = this.visCanvas.getContext('2d')!;
    const s = this.visCanvas.width;
    ctx.clearRect(0, 0, s, s);
    const px = s * CELL / (2 * worldR);
    const side = px * g.beamRadius(-g.heading.y, g.heading.x);
    const gdx = ctx.createRadialGradient(s / 2, s / 2, side * 0.65, s / 2, s / 2, side * 1.55);
    gdx.addColorStop(0, 'rgba(2,5,11,0)');
    gdx.addColorStop(1, `rgba(2,5,11,${0.25 + dark * 0.6})`);
    ctx.fillStyle = gdx;
    ctx.fillRect(0, 0, s, s);

    // Направленный луч фонаря или слабый круг телефонов
    if (g.beamActive() && dark > 0.15) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      const ang = Math.atan2(g.heading.y, g.heading.x);
      ctx.translate(s / 2, s / 2);
      const length = g.visibility() * px;
      const cone = ctx.createRadialGradient(0, 0, 0, 0, 0, length * 1.05);
      cone.addColorStop(0, '#000');
      cone.addColorStop(0.7, '#000');
      cone.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, length * 1.05, ang - balance.torchHalfAngle, ang + balance.torchHalfAngle);
      ctx.closePath();
      ctx.fillStyle = cone;
      ctx.fill();
      ctx.restore();
    } else if ((g.phoneLightActive() || g.lighterLightActive()) && dark > 0.15) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      const rad = g.phoneLightActive() ? balance.phoneLightRadius : g.lighterRadius();
      const r = rad * px * 1.05;
      const soft = ctx.createRadialGradient(s / 2, s / 2, r * 0.25, s / 2, s / 2, r);
      soft.addColorStop(0, 'rgba(0,0,0,0.85)');
      soft.addColorStop(0.65, 'rgba(0,0,0,0.45)');
      soft.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = soft;
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    this.visTex.needsUpdate = true;
  }

  private updatePathLine(g: GameState) {
    if (this.pathLine) {
      this.scene.remove(this.pathLine);
      this.pathLine.geometry.dispose();
      (this.pathLine.material as THREE.Material).dispose();
      this.pathLine = null;
    }
    if (!g.path.length) return;
    const pts = [tileToWorld(g.rx, g.ry), ...g.path.map((p) => tileToWorld(p.x, p.y))];
    const geo = new THREE.BufferGeometry().setFromPoints(
      pts.map((p) => new THREE.Vector3(p.x, 0.18, p.z)),
    );
    const mat = new THREE.LineBasicMaterial({
      color: g.running ? 0xffc45a : 0xe8d9a0,
      transparent: true,
      opacity: 0.85,
      depthTest: true,
    });
    this.pathLine = new THREE.Line(geo, mat);
    this.scene.add(this.pathLine);
  }

  update(g: GameState, dt: number, now: number) {
    if (!this.built) return;
    this.waterTime += dt;
    this.zoom += (this.targetZoom - this.zoom) * Math.min(1, dt * 6);
    const aspect = this.renderer.domElement.clientWidth / Math.max(1, this.renderer.domElement.clientHeight);
    this.camera.left = (-this.zoom * aspect) / 2;
    this.camera.right = (this.zoom * aspect) / 2;
    this.camera.top = this.zoom / 2;
    this.camera.bottom = -this.zoom / 2;
    this.camera.updateProjectionMatrix();

    const kolyaPos = tileToWorld(g.rx, g.ry);
    this.kolya.root.position.set(kolyaPos.x, 0, kolyaPos.z);
    const ang = Math.atan2(g.heading.x, g.heading.y);
    this.kolya.root.rotation.y = ang;
    this.kolya.setAnim(g.anim, now / 1000);
    this.kolya.setEquipment(g);

    if (now < g.canThrowUntil) {
      if (!this.discardedCan) {
        this.discardedCan = new THREE.Mesh(
          new THREE.CylinderGeometry(0.12, 0.12, 0.26, 12),
          new THREE.MeshStandardMaterial({ color: 0xe3b069, metalness: 0.25 }),
        );
        this.actorsGroup.add(this.discardedCan);
      }
      const u = 1 - (g.canThrowUntil - now) / 900;
      this.discardedCan.visible = true;
      this.discardedCan.position.set(kolyaPos.x + 0.4 + u * 2, 1.2 * (1 - u) + 1.4 * Math.sin(Math.PI * u), kolyaPos.z - u);
      this.discardedCan.rotation.z = u * 15;
    } else if (this.discardedCan) this.discardedCan.visible = false;

    // Верёвочный мост
    this.updateRopeMesh(g);

    // Camera follow
    const camTarget = kolyaPos.clone();
    this.camera.position.set(
      camTarget.x + this.camOffset.x,
      this.camOffset.y,
      camTarget.z + this.camOffset.z,
    );
    this.camera.lookAt(camTarget.x, 0.5, camTarget.z);
    this.sun.target.position.copy(camTarget);
    this.sun.target.updateMatrixWorld();

    // Lighting day/night
    const dark = g.darkness();
    const dayColor = new THREE.Color(0x87a0c0);
    const nightColor = new THREE.Color(0x030610);
    const fogColor = dayColor.clone().lerp(nightColor, dark);
    this.scene.background = fogColor;
    (this.scene.fog as THREE.FogExp2).color.copy(fogColor);
    // Туман до горизонта — край карты не читается как обрыв
    // Orthographic camera is ~33 world units away even at Kolya's feet.
    (this.scene.fog as THREE.FogExp2).density = 0.014 + dark * 0.004;

    this.updateVisibilityOverlay(g, kolyaPos);
    this.updatePathLine(g);

    // Фото-артефакты летят к Коле
    for (let i = this.photoFlies.length - 1; i >= 0; i--) {
      const fly = this.photoFlies[i];
      fly.t += dt * 1.35;
      fly.to.set(kolyaPos.x, 1.3, kolyaPos.z);
      const u = Math.min(1, fly.t);
      const ease = u * u * (3 - 2 * u);
      fly.mesh.position.lerpVectors(fly.from, fly.to, ease);
      fly.mesh.position.y += Math.sin(ease * Math.PI) * 1.4;
      fly.mesh.rotation.y += dt * 8;
      fly.mesh.scale.setScalar(1.2 * (1 - ease * 0.85));
      if (u >= 1) {
        this.actorsGroup.remove(fly.mesh);
        this.photoFlies.splice(i, 1);
      }
    }

    this.sun.intensity = THREE.MathUtils.lerp(1.35, 0, dark);
    this.ambient.intensity = THREE.MathUtils.lerp(0.4, 0.018, dark);
    this.hemi.intensity = THREE.MathUtils.lerp(0.55, 0.035, dark);
    this.moon.intensity = THREE.MathUtils.lerp(0.05, 0.075, dark);
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(1.05, 0.68, dark);

    const hLen = Math.hypot(g.heading.x, g.heading.y) || 1;
    const hdx = g.heading.x / hLen;
    const hdz = g.heading.y / hLen;

    // Torch / телефоны / зажигалка
    if (g.beamActive() && dark > 0.15) {
      this.torch.intensity = 78 * dark;
      this.torch.position.set(kolyaPos.x + hdx * 1.35, 1.45, kolyaPos.z + hdz * 1.35);
      this.torch.target.position.set(
        kolyaPos.x + hdx * 7.5,
        0.2,
        kolyaPos.z + hdz * 7.5,
      );
      this.torch.target.updateMatrixWorld();
      this.torch.distance = (balance.visibilityNight + balance.torchForwardBonus) * CELL;
      this.torchHalo.intensity = 2.8 * dark;
      this.torchHalo.distance = balance.torchHalo * CELL * 1.4;
      this.torchHalo.position.set(kolyaPos.x + hdx * 0.6, 1.1, kolyaPos.z + hdz * 0.6);
      for (const pl of this.phoneLights) pl.intensity = 0;
      this.lighterLight.intensity = 0;
    } else if (g.phoneLightActive() && dark > 0.15) {
      this.torch.intensity = 0;
      this.torchHalo.intensity = 0;
      this.lighterLight.intensity = 0;
      const carriers: { x: number; z: number }[] = [{ x: kolyaPos.x, z: kolyaPos.z }];
      for (const p of g.party) {
        if (p.zombie) continue;
        const wp = tileToWorld(p.rx, p.ry);
        carriers.push({ x: wp.x, z: wp.z });
      }
      for (let i = 0; i < this.phoneLights.length; i++) {
        const pl = this.phoneLights[i];
        const c = carriers[i];
        if (!c) {
          pl.intensity = 0;
          continue;
        }
        pl.intensity = 1.35 * dark;
        pl.distance = balance.phoneLightRadius * CELL * 1.2;
        pl.position.set(c.x + 0.15, 1.35, c.z + 0.1);
      }
    } else if (g.lighterLightActive() && dark > 0.15) {
      this.torch.intensity = 0;
      this.torchHalo.intensity = 0;
      for (const pl of this.phoneLights) pl.intensity = 0;
      this.lighterLight.intensity = (g.inv.turbo ? 2.4 : 1.5) * dark;
      this.lighterLight.distance = g.lighterRadius() * CELL * 1.35;
      this.lighterLight.color.set(g.inv.turbo ? 0xffc878 : 0xff9944);
      this.lighterLight.position.set(kolyaPos.x + hdx * 0.35, 1.15, kolyaPos.z + hdz * 0.35);
    } else {
      this.torch.intensity = 0;
      this.torchHalo.intensity = 0;
      this.lighterLight.intensity = 0;
      for (const pl of this.phoneLights) pl.intensity = 0;
    }

    // Дождь — капли падают с неба
    if (this.rainDrops && this.rainGeo && this.rainVel && this.rainLen) {
      this.rainDrops.visible = g.raining;
      if (g.raining) {
        this.rainDrops.position.set(kolyaPos.x, 0, kolyaPos.z);
        const pos = this.rainGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = pos.array as Float32Array;
        for (let i = 0; i < this.rainVel.length; i++) {
          let y = arr[i * 6 + 1] - this.rainVel[i] * dt;
          if (y < 0) {
            const x = (Math.random() - 0.5) * 52;
            const z = (Math.random() - 0.5) * 52;
            y = 14 + Math.random() * 10;
            arr[i * 6] = x;
            arr[i * 6 + 2] = z;
            arr[i * 6 + 3] = x;
            arr[i * 6 + 5] = z;
          }
          const L = this.rainLen[i];
          arr[i * 6 + 1] = y;
          arr[i * 6 + 4] = y - L;
        }
        pos.needsUpdate = true;
        const rainFog = fogColor.clone().lerp(new THREE.Color(0x4a5a68), 0.1);
        this.scene.background = rainFog;
        (this.scene.fog as THREE.FogExp2).color.copy(rainFog);
      }
    }

    // Газы от несварения — по fartUntil (anim часто сбивается на walk)
    if (now < g.fartUntil && this.gasPuffs.length < 18) {
      if (Math.random() < dt * 16) {
        const puff = new THREE.Mesh(
          new THREE.SphereGeometry(0.2 + Math.random() * 0.16, 7, 5),
          new THREE.MeshBasicMaterial({
            color: 0xa8b85a,
            transparent: true,
            opacity: 0.62,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        puff.position.set(
          kolyaPos.x - hdx * 0.4 + (Math.random() - 0.5) * 0.35,
          0.35 + Math.random() * 0.3,
          kolyaPos.z - hdz * 0.4 + (Math.random() - 0.5) * 0.35,
        );
        this.actorsGroup.add(puff);
        this.gasPuffs.push({ mesh: puff, life: 1.35 });
      }
    }
    for (let i = this.gasPuffs.length - 1; i >= 0; i--) {
      const p = this.gasPuffs[i];
      p.life -= dt;
      p.mesh.position.y += dt * 0.55;
      p.mesh.position.x += (Math.random() - 0.5) * dt * 0.4;
      p.mesh.scale.multiplyScalar(1 + dt * 1.2);
      const mat = p.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, p.life * 0.48);
      if (p.life <= 0) {
        this.actorsGroup.remove(p.mesh);
        this.gasPuffs.splice(i, 1);
      }
    }

    // Fire
    if (g.restFire) {
      this.fireLight.intensity = 3.5 + Math.sin(now / 120) * 0.6;
      this.fireLight.position.set(kolyaPos.x + 0.8, 0.8, kolyaPos.z);
      if (!this.fireMesh) {
        this.fireMesh = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.6, 5), mats.fire);
        this.actorsGroup.add(this.fireMesh);
      }
      this.fireMesh.visible = true;
      this.fireMesh.position.set(kolyaPos.x + 0.8, 0.35, kolyaPos.z);
      this.fireMesh.scale.y = 1 + Math.sin(now / 90) * 0.2;
    } else {
      this.fireLight.intensity = 0;
      if (this.fireMesh) this.fireMesh.visible = false;
    }

    // Tent when sleeping
    if (g.sleeping) {
      if (!this.tentMesh) {
        const tent = new THREE.Group();
        const a = new THREE.Mesh(new THREE.ConeGeometry(1.1, 1.4, 3), mats.tent);
        a.position.y = 0.7;
        tent.add(a);
        this.tentMesh = tent;
        this.actorsGroup.add(tent);
      }
      this.tentMesh.visible = true;
      this.tentMesh.position.set(kolyaPos.x - 0.6, 0, kolyaPos.z + 0.4);
      this.kolya.root.visible = false;
    } else {
      this.kolya.root.visible = true;
      if (this.tentMesh) this.tentMesh.visible = false;
    }

    // Visibility culling for props
    const vis = g.visibility();
    for (const [key, mesh] of this.tileProps) {
      const [sx, sy] = key.split(',').map(Number);
      const seen = getTile(g.world, sx, sy)?.seen;
      const inSight = g.inSight(sx, sy);
      mesh.visible = !!(seen && (dark < 0.35 || inSight));
      // Crown fade when occluding player
      if (mesh.visible) {
        const d = Math.hypot(sx - g.rx, sy - g.ry);
        const depth = sx + sy;
        const playerDepth = g.rx + g.ry;
        if (d < 2.2 && depth >= playerDepth) {
          mesh.traverse((c) => {
            if ((c as THREE.Mesh).isMesh) {
              const m = (c as THREE.Mesh).material as THREE.MeshStandardMaterial;
              if (m && m.transparent !== undefined) {
                m.transparent = true;
                m.opacity = 0.35;
              }
            }
          });
        } else {
          mesh.traverse((c) => {
            if ((c as THREE.Mesh).isMesh) {
              const m = (c as THREE.Mesh).material as THREE.MeshStandardMaterial;
              if (m && m.opacity !== undefined && m.opacity < 1) {
                m.opacity = 1;
                m.transparent = false;
              }
            }
          });
        }
      }
    }

    // Terrain visibility — fog handles distant; hide water shimmer far
    void vis;

    // Companions
    const liveIds = new Set(g.party.map((p) => p.id));
    for (const p of g.party) {
      let ch = this.companions.get(p.id);
      if (!ch) {
        ch = createCharacter({
          zombie: p.zombie,
          scale: 0.92,
          look: p.id,
        });
        this.companions.set(p.id, ch);
        this.actorsGroup.add(ch.root);
      }
      const pos = tileToWorld(p.rx, p.ry);
      ch.root.position.set(pos.x, 0, pos.z);
      ch.root.visible = g.inSight(p.rx, p.ry) || Math.hypot(p.rx - g.rx, p.ry - g.ry) < 8;
      if (ch.label) ch.label.visible = false;
      const distracted = !!p.distract;
      const stuck = p.distract?.kind === 'stuck' && (p.distract.steps ?? 0) >= 2;
      const mdx = p.x - p.rx;
      const mdy = p.y - p.ry;
      const moving =
        Math.hypot(mdx, mdy) > 0.04 ||
        (!distracted && (g.anim === 'walk' || g.anim === 'tired')) ||
        (distracted && !stuck);
      // Рюкзак сзади: смотрим по направлению хода (как Коля)
      if (distracted && p.distract && Math.hypot(p.distract.tx - p.rx, p.distract.ty - p.ry) > 0.15) {
        ch.root.rotation.y = Math.atan2(p.distract.tx - p.rx, p.distract.ty - p.ry);
      } else if (Math.hypot(mdx, mdy) > 0.02) {
        ch.root.rotation.y = Math.atan2(mdx, mdy);
      } else {
        ch.root.rotation.y = Math.atan2(g.heading.x, g.heading.y);
      }
      ch.setAnim(
        g.restOpen || g.sleeping ? 'sit' : stuck ? 'idle' : moving ? 'walk' : 'idle',
        now / 1000,
      );
    }
    for (const [id, ch] of this.companions) {
      if (!liveIds.has(id)) {
        ch.root.visible = false;
      }
    }
    for (const p of g.lost) {
      let ch = this.companions.get(p.id);
      if (!ch) {
        ch = createCharacter({ color: 0x8a9a7a, scale: 0.92, label: '?' });
        this.companions.set(p.id, ch);
        this.actorsGroup.add(ch.root);
      } else if (ch.label) {
        ch.label.visible = true;
      }
      const pos = tileToWorld(p.x, p.y);
      ch.root.position.set(pos.x, 0, pos.z);
      ch.root.visible = g.inSight(p.x, p.y);
      if (p.coming && p.facing) ch.root.rotation.y = Math.atan2(p.facing.x, p.facing.y);
      ch.setAnim(p.coming ? 'walk' : 'idle', now / 1000);
    }
    for (const z of g.zombies) {
      let ch = this.companions.get(z.id);
      if (!ch) {
        ch = createCharacter({ color: 0x6a7a5a, zombie: true, scale: 0.92 });
        this.companions.set(z.id, ch);
        this.actorsGroup.add(ch.root);
      }
      const pos = tileToWorld(z.rx, z.ry);
      ch.root.position.set(pos.x, 0, pos.z);
      ch.root.visible = g.inSight(z.x, z.y);
      if (z.facing) ch.root.rotation.y = Math.atan2(z.facing.x, z.facing.y);
      ch.setAnim(z.coming ? 'walk' : 'idle', now / 1000);
    }

    // Собака: хаотичный бег или погоня за кабаном
    for (const p of g.party) {
      if (!p.dog || p.zombie) continue;
      let dog = this.dogMeshes.get(p.id);
      if (!dog) {
        dog = createDog();
        dog.userData.ox = 0.6;
        dog.userData.oz = 0.2;
        dog.userData.vx = 0.8;
        dog.userData.vz = -0.5;
        dog.userData.nextTurn = now + 400;
        this.dogMeshes.set(p.id, dog);
        this.actorsGroup.add(dog);
      }
      const owner = tileToWorld(p.rx, p.ry);
      if (g.dogChase && now < g.dogChase.until) {
        const target = tileToWorld(g.dogChase.x, g.dogChase.y);
        dog.position.x += (target.x - dog.position.x) * Math.min(1, dt * 5);
        dog.position.z += (target.z - dog.position.z) * Math.min(1, dt * 5);
        dog.position.y = 0;
        dog.rotation.y = Math.atan2(target.x - dog.position.x, target.z - dog.position.z);
        dog.userData.ox = dog.position.x - owner.x;
        dog.userData.oz = dog.position.z - owner.z;
        this.showBarkFx(dog.position.x, dog.position.z, now);
      } else {
        if (now > dog.userData.nextTurn) {
          dog.userData.vx = (Math.random() - 0.5) * 2.4;
          dog.userData.vz = (Math.random() - 0.5) * 2.4;
          dog.userData.nextTurn = now + 280 + Math.random() * 900;
        }
        dog.userData.ox += dog.userData.vx * dt;
        dog.userData.oz += dog.userData.vz * dt;
        const lim = 1.35;
        if (Math.hypot(dog.userData.ox, dog.userData.oz) > lim) {
          const sc = lim / Math.hypot(dog.userData.ox, dog.userData.oz);
          dog.userData.ox *= sc;
          dog.userData.oz *= sc;
          dog.userData.vx *= -0.6;
          dog.userData.vz *= -0.6;
          dog.userData.nextTurn = now + 200;
        }
        dog.position.set(owner.x + dog.userData.ox, 0, owner.z + dog.userData.oz);
        dog.rotation.y = Math.atan2(dog.userData.vx, dog.userData.vz);
      }
      dog.visible = g.inSight(p.rx, p.ry) || Math.hypot(p.rx - g.rx, p.ry - g.ry) < 8;
    }
    for (const [id, dog] of this.dogMeshes) {
      if (!g.party.some((p) => p.id === id && p.dog)) dog.visible = false;
    }
    if (this.barkFx && (!g.dogChase || now > g.dogChase.until)) this.barkFx.visible = false;

    // Friend reacts when close
    const goal = g.world.meta.goal;
    const nearFriend = Math.hypot(g.rx - goal.x, g.ry - goal.y) < 5;
    this.friend.root.visible = getTile(g.world, goal.x, goal.y)?.seen || nearFriend;
    this.friend.setAnim(nearFriend ? 'idle' : 'sit', now / 1000);

    // Boars
    while (this.boarMeshes.length < g.boars.length) {
      const b = createBoar();
      this.actorsGroup.add(b);
      this.boarMeshes.push(b);
    }
    for (let i = 0; i < this.boarMeshes.length; i++) {
      const mesh = this.boarMeshes[i];
      const b = g.boars[i];
      if (!b) {
        mesh.visible = false;
        continue;
      }
      const pos = tileToWorld(b.x, b.y);
      mesh.position.set(pos.x, 0, pos.z);
      // Модель смотрит вдоль +X → ориентация по скорости в плоскости XZ
      const spd = Math.hypot(b.vx, b.vy);
      if (spd > 0.05) mesh.rotation.y = Math.atan2(b.vy, b.vx);
      mesh.visible = g.inSight(b.x, b.y);
    }

    // Белки
    while (this.squirrelMeshes.length < g.squirrels.length) {
      const s = createSquirrel();
      this.actorsGroup.add(s);
      this.squirrelMeshes.push(s);
    }
    for (let i = 0; i < this.squirrelMeshes.length; i++) {
      const mesh = this.squirrelMeshes[i];
      const s = g.squirrels[i];
      if (!s) {
        mesh.visible = false;
        continue;
      }
      const pos = tileToWorld(s.x, s.y);
      mesh.position.set(pos.x, 0, pos.z);
      const spd = Math.hypot(s.vx, s.vy);
      if (spd > 0.05) mesh.rotation.y = Math.atan2(s.vy, s.vx);
      // Лёгкий «скачок»
      mesh.position.y = Math.abs(Math.sin(now / 70 + i)) * 0.06;
      mesh.visible = g.inSight(s.x, s.y) || Math.hypot(s.x - g.rx, s.y - g.ry) < 12;
    }

    // Бобр у просеки
    if (g.beaver) {
      if (!this.beaverMesh) {
        this.beaverMesh = createBeaver();
        this.actorsGroup.add(this.beaverMesh);
      }
      const bv = g.beaver;
      const pos = tileToWorld(bv.x, bv.y);
      this.beaverMesh.position.set(pos.x, 0, pos.z);
      this.beaverMesh.rotation.y = bv.facing;
      // Ритм грызения — лёгкий кивок головы вперёд
      const gnaw = Math.sin(now / 180) * 0.12;
      this.beaverMesh.position.x += Math.cos(bv.facing) * gnaw * 0.15;
      this.beaverMesh.position.z += Math.sin(bv.facing) * gnaw * 0.15;
      this.beaverMesh.visible =
        g.inSight(bv.x, bv.y) || Math.hypot(bv.x - g.rx, bv.y - g.ry) < 14;
    } else if (this.beaverMesh) {
      this.beaverMesh.visible = false;
    }

    // Hallucination
    if (now < g.effectUntil) {
      this.camera.rotateZ(Math.sin(now / 200) * 0.02);
      this.renderer.toneMappingExposure = 1.4 + Math.sin(now / 150) * 0.3;
    }
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  /** Экранные координаты клетки относительно canvas (для отлетающих цифр) */
  projectTile(tx: number, ty: number, height = 1.7): { x: number; y: number } | null {
    const pos = tileToWorld(tx, ty);
    pos.y = height;
    const ndc = pos.clone().project(this.camera);
    if (!Number.isFinite(ndc.x) || !Number.isFinite(ndc.y)) return null;
    const el = this.renderer.domElement;
    return {
      x: (ndc.x * 0.5 + 0.5) * el.clientWidth,
      y: (-ndc.y * 0.5 + 0.5) * el.clientHeight,
    };
  }
}

export { CELL, balance };
