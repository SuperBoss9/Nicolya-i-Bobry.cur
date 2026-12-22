import * as THREE from 'three';
import { mats } from './materials';
import type { AnimState, GameState } from '../game/GameState';

export interface CharacterHandle {
  root: THREE.Group;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  body: THREE.Object3D;
  head: THREE.Object3D;
  hat: THREE.Object3D | null;
  backpack: THREE.Object3D | null;
  label?: THREE.Sprite;
  setAnim: (anim: AnimState, t: number) => void;
  setEquipment: (g: GameState) => void;
}

function makeLabel(text: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 64);
  ctx.font = 'bold 28px Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.strokeStyle = '#1a1a12';
  ctx.lineWidth = 5;
  ctx.strokeText(text, 128, 40);
  ctx.fillStyle = '#f0e6c8';
  ctx.fillText(text, 128, 40);
  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(1.8, 0.45, 1);
  // Выше головы, чтобы вода/туман не перекрывали
  spr.position.y = 2.85;
  spr.renderOrder = 999;
  spr.center.set(0.5, 0);
  return spr;
}

const COMPANION_LOOKS: {
  body: number;
  jacket: number;
  pants: number;
  hat: 'panama' | 'beanie' | 'cap';
  hatColor: number;
}[] = [
  { body: 0x6a7a58, jacket: 0x3a4a38, pants: 0x4a5540, hat: 'panama', hatColor: 0x6b7054 },
  { body: 0x5a6a78, jacket: 0x2a3a48, pants: 0x3a4048, hat: 'beanie', hatColor: 0x8a3030 },
  { body: 0x7a6a50, jacket: 0x4a3828, pants: 0x5a5040, hat: 'cap', hatColor: 0x2a3540 },
  { body: 0x586868, jacket: 0x1e3a3a, pants: 0x3a4840, hat: 'beanie', hatColor: 0x3a5a78 },
  { body: 0x6a5a48, jacket: 0x5a4030, pants: 0x4a3a30, hat: 'panama', hatColor: 0x8a7a50 },
  { body: 0x4a5a4a, jacket: 0x2a4528, pants: 0x3a4a38, hat: 'cap', hatColor: 0x6a3030 },
];

const ZOMBIE_FLIES = 9;

/** Кисти, глаза, лохмотья, палатка на верёвке и рой мух */
function addZombieDetails(
  root: THREE.Group,
  parts: { head: THREE.Object3D; leftLeg: THREE.Object3D; leftArm: THREE.Object3D; rightArm: THREE.Object3D },
  skin: THREE.Material,
  cloth: THREE.Material,
) {
  for (const arm of [parts.leftArm, parts.rightArm]) {
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), skin);
    hand.position.y = -0.5;
    hand.scale.set(0.8, 1.3, 0.6);
    arm.add(hand);
    // Рваный рукав
    const cuff = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.16, 5, 1, true), cloth);
    cuff.position.y = -0.33;
    arm.add(cuff);
  }

  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xe6e2a0, roughness: 0.6 });
  for (const sx of [-0.08, 0.08]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(sx < 0 ? 0.045 : 0.035, 6, 4), eyeMat);
    eye.position.set(sx, 0.03, 0.19);
    parts.head.add(eye);
  }

  // Лохмотья по подолу куртки и голое колено
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2;
    const rag = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.2 + (i % 3) * 0.07, 3), cloth);
    rag.rotation.x = Math.PI;
    rag.position.set(Math.sin(ang) * 0.24, 0.78, Math.cos(ang) * 0.2);
    root.add(rag);
  }
  const knee = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6), skin);
  knee.position.set(0, -0.24, 0.05);
  parts.leftLeg.add(knee);

  const tent = new THREE.Group();
  for (const [x, z, r, h, turn] of [
    [0, 0, 0.42, 0.34, 0.3],
    [0.24, -0.34, 0.34, 0.24, 1.1],
    [-0.22, -0.5, 0.3, 0.18, 2],
  ] as const) {
    const fold = new THREE.Mesh(new THREE.ConeGeometry(r, h, 5), mats.tent);
    fold.position.set(x, h / 2, z);
    fold.rotation.y = turn;
    fold.castShadow = true;
    tent.add(fold);
  }
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.1, 5), mats.trunk);
  pole.position.set(0.12, 0.24, -0.35);
  pole.rotation.set(1.35, 0, 0.35);
  tent.add(pole);
  tent.position.z = -1.35;
  root.add(tent);

  // Верёвка от пояса к палатке
  const from = new THREE.Vector3(0, 0.85, -0.25);
  const to = new THREE.Vector3(0, 0.22, -1.2);
  const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, from.distanceTo(to), 4), mats.trunk);
  rope.position.copy(from).add(to).multiplyScalar(0.5);
  rope.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
  root.add(rope);

  const flyGeo = new THREE.SphereGeometry(0.028, 5, 4);
  const flyMat = new THREE.MeshBasicMaterial({ color: 0x14160e });
  const flies: THREE.Mesh[] = [];
  for (let i = 0; i < ZOMBIE_FLIES; i++) {
    const fly = new THREE.Mesh(flyGeo, flyMat);
    flies.push(fly);
    root.add(fly);
  }

  const animate = (t: number, moving: boolean) => {
    flies.forEach((fly, i) => {
      const dir = i % 2 ? 1 : -1;
      const ang = t * dir * (2.2 + (i % 4) * 0.55) + i * 2.4;
      const r = 0.38 + (i % 3) * 0.1 + Math.sin(t * 7 + i) * 0.06;
      fly.position.set(
        Math.cos(ang) * r,
        parts.head.position.y + 0.1 + Math.sin(t * 3.7 + i * 1.7) * 0.28,
        Math.sin(ang) * r,
      );
    });
    // Палатку мотает по земле
    tent.rotation.y = moving ? Math.sin(t * 2.5) * 0.18 : 0;
  };
  return { animate };
}

export function createCharacter(
  opts: {
    color?: number;
    label?: string;
    zombie?: boolean;
    scale?: number;
    /** Более детальная фигура Коли под экипировку меню */
    hero?: boolean;
    /** Разный лук походников (0..n) */
    look?: number;
  } = {},
): CharacterHandle {
  const root = new THREE.Group();
  const scale = opts.scale ?? 1;
  root.scale.setScalar(scale);
  const hero = !!opts.hero;
  const look = COMPANION_LOOKS[(opts.look ?? 0) % COMPANION_LOOKS.length];

  const bodyMat = mats.clothes.clone();
  bodyMat.color = new THREE.Color(opts.color ?? (hero ? 0xb9a176 : look.body));
  if (opts.zombie) bodyMat.color = new THREE.Color(0x6a7a5a);

  const jacketMat = mats.jacket.clone();
  jacketMat.color = new THREE.Color(hero ? 0x3d4a52 : opts.zombie ? 0x4b4a38 : look.jacket);
  const torso = new THREE.Mesh(
    new THREE.CapsuleGeometry(hero ? 0.3 : 0.28, hero ? 0.58 : 0.55, 5, 10),
    bodyMat,
  );
  torso.position.y = 1.05;
  torso.castShadow = true;
  root.add(torso);

  // Куртка: у Коли — по инвентарю; у походников — всегда своя
  {
    const chest = new THREE.Mesh(
      new THREE.BoxGeometry(hero ? 0.52 : 0.48, hero ? 0.42 : 0.38, hero ? 0.28 : 0.26),
      jacketMat,
    );
    chest.position.set(0, 1.12, 0.02);
    chest.castShadow = true;
    chest.name = 'jacketPanel';
    root.add(chest);
    const collar = new THREE.Mesh(new THREE.BoxGeometry(hero ? 0.36 : 0.32, 0.08, 0.2), jacketMat);
    collar.position.set(0, 1.38, 0.06);
    collar.name = 'collar';
    root.add(collar);
    if (hero) {
      chest.visible = false;
      collar.visible = false;
    }
  }

  const headMat = mats.skin.clone();
  if (hero) headMat.color = new THREE.Color(0xd4a07a); // чуть теплее под рыжий
  if (opts.zombie) headMat.color = new THREE.Color(0x7f9468);
  const head = new THREE.Mesh(new THREE.SphereGeometry(hero ? 0.24 : 0.22, 12, 10), headMat);
  head.position.y = 1.72;
  head.castShadow = true;
  root.add(head);

  if (hero) {
    const ginger = new THREE.MeshStandardMaterial({ color: 0xc45a22, roughness: 0.88 });
    // Небольшая шевелюра
    const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.245, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), ginger);
    hairCap.position.set(0, 1.78, -0.02);
    hairCap.castShadow = true;
    root.add(hairCap);
    for (const [sx, sy, sz, r] of [
      [-0.14, 1.78, 0.06, 0.07],
      [0.14, 1.78, 0.06, 0.07],
      [0, 1.88, -0.02, 0.09],
      [-0.1, 1.84, -0.1, 0.065],
      [0.1, 1.84, -0.1, 0.065],
      [0, 1.82, 0.12, 0.05],
    ] as const) {
      const lock = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), ginger);
      lock.position.set(sx, sy, sz);
      root.add(lock);
    }
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 4), headMat);
    nose.position.set(0, 1.7, 0.2);
    root.add(nose);
    const brow = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.03, 0.04),
      new THREE.MeshStandardMaterial({ color: 0xa04818, roughness: 0.9 }),
    );
    brow.position.set(0, 1.8, 0.18);
    root.add(brow);
    for (const sx of [-0.08, 0.08]) {
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(0.035, 6, 4),
        new THREE.MeshStandardMaterial({ color: 0x1a1a14 }),
      );
      eye.position.set(sx, 1.74, 0.19);
      root.add(eye);
    }
  }

  const pantsMat = mats.pantsCamo.clone();
  if (!hero && !opts.zombie) pantsMat.color = new THREE.Color(look.pants);

  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.12, 0.55, 0);
  const ll = new THREE.Mesh(new THREE.CapsuleGeometry(hero ? 0.1 : 0.09, 0.35, 4, 8), pantsMat);
  ll.position.y = -0.25;
  leftLeg.add(ll);
  const lb = new THREE.Mesh(new THREE.BoxGeometry(hero ? 0.18 : 0.16, 0.12, hero ? 0.34 : 0.28), mats.boots);
  lb.position.set(0, -0.5, 0.06);
  lb.name = 'boot';
  leftLeg.add(lb);
  root.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.12, 0.55, 0);
  const rl = new THREE.Mesh(new THREE.CapsuleGeometry(hero ? 0.1 : 0.09, 0.35, 4, 8), pantsMat);
  rl.position.y = -0.25;
  rightLeg.add(rl);
  const rb = new THREE.Mesh(new THREE.BoxGeometry(hero ? 0.18 : 0.16, 0.12, hero ? 0.34 : 0.28), mats.boots);
  rb.position.set(0, -0.5, 0.06);
  rb.name = 'boot';
  rightLeg.add(rb);
  root.add(rightLeg);

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.38, 1.25, 0);
  const la = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.34, 3, 6), bodyMat);
  la.position.y = -0.22;
  leftArm.add(la);
  root.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.38, 1.25, 0);
  const ra = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.34, 3, 6), bodyMat);
  ra.position.y = -0.22;
  rightArm.add(ra);
  root.add(rightArm);

  let hat: THREE.Object3D | null = new THREE.Group();
  if (hero) {
    // MultiCam: пятнистый камуфляж на панаме Коли
    const camoCanvas = document.createElement('canvas');
    camoCanvas.width = 64;
    camoCanvas.height = 64;
    const cctx = camoCanvas.getContext('2d')!;
    cctx.fillStyle = '#6b7054';
    cctx.fillRect(0, 0, 64, 64);
    const blobs: [string, number, number, number][] = [
      ['#4a5240', 8, 12, 10],
      ['#8a8660', 40, 18, 12],
      ['#3d4535', 22, 40, 9],
      ['#c2b48a', 50, 45, 8],
      ['#5c6848', 12, 50, 11],
      ['#2f3528', 35, 8, 7],
      ['#9a9168', 5, 30, 6],
      ['#7a7c50', 48, 30, 9],
    ];
    for (const [col, x, y, r] of blobs) {
      cctx.fillStyle = col;
      cctx.beginPath();
      cctx.ellipse(x, y, r, r * 0.7, 0.3, 0, Math.PI * 2);
      cctx.fill();
    }
    const camoTex = new THREE.CanvasTexture(camoCanvas);
    camoTex.colorSpace = THREE.SRGBColorSpace;
    const camoMat = new THREE.MeshStandardMaterial({ map: camoTex, roughness: 0.88 });
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.04, 16), camoMat);
    brim.position.y = 1.9;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.18, 12), camoMat);
    crown.position.y = 2.0;
    hat.add(brim, crown);
    hat.visible = false;
  } else if (!opts.zombie) {
    const hatMat = new THREE.MeshStandardMaterial({ color: look.hatColor, roughness: 0.88 });
    if (look.hat === 'beanie') {
      const crown = new THREE.Mesh(new THREE.SphereGeometry(0.23, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.65), hatMat);
      crown.position.set(0, 1.86, 0);
      const pom = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 4), hatMat);
      pom.position.set(0, 2.05, 0);
      hat.add(crown, pom);
    } else if (look.hat === 'cap') {
      const crown = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), hatMat);
      crown.position.set(0, 1.86, -0.02);
      const bill = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 0.18), hatMat);
      bill.position.set(0, 1.78, 0.2);
      hat.add(crown, bill);
    } else {
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.035, 14), hatMat);
      brim.position.y = 1.88;
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.16, 12), hatMat);
      crown.position.y = 1.98;
      hat.add(brim, crown);
    }
    hat.visible = true;
  }
  root.add(hat);

  const backpack = new THREE.Group();
  const packBody = new THREE.Mesh(
    new THREE.BoxGeometry(hero ? 0.42 : 0.35, hero ? 0.52 : 0.45, hero ? 0.26 : 0.2),
    new THREE.MeshStandardMaterial({ color: 0x4a3a28, roughness: 0.88 }),
  );
  packBody.position.set(0, 1.15, -0.3);
  packBody.castShadow = true;
  backpack.add(packBody);
  if (hero) {
    const strapL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.04), mats.trunk);
    strapL.position.set(-0.16, 1.2, -0.12);
    const strapR = strapL.clone();
    strapR.position.x = 0.16;
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.12), mats.trunk);
    pouch.position.set(0, 0.95, -0.38);
    backpack.add(strapL, strapR, pouch);
  }
  root.add(backpack);

  const zombie = opts.zombie
    ? addZombieDetails(root, { head, leftLeg, leftArm, rightArm }, headMat, jacketMat)
    : null;

  let labelSpr: THREE.Sprite | undefined;
  if (opts.label) {
    labelSpr = makeLabel(opts.label);
    root.add(labelSpr);
  }

  const setAnim = (anim: AnimState, t: number) => {
    const walk = Math.sin(t * 8);
    leftLeg.rotation.x = 0;
    rightLeg.rotation.x = 0;
    leftArm.rotation.x = 0;
    rightArm.rotation.x = 0;
    torso.rotation.x = 0;
    torso.position.y = 1.05;
    root.position.y = 0;

    switch (anim) {
      case 'walk': {
        const pace = Math.sin(t * 10);
        leftLeg.rotation.x = pace * 0.75;
        rightLeg.rotation.x = -pace * 0.75;
        leftArm.rotation.x = -pace * 0.55;
        rightArm.rotation.x = pace * 0.55;
        root.position.y = Math.abs(pace) * 0.05;
        break;
      }
      case 'tired':
        leftLeg.rotation.x = walk * 0.35;
        rightLeg.rotation.x = -walk * 0.35;
        torso.rotation.x = 0.25;
        break;
      case 'sit':
        leftLeg.rotation.x = -1.2;
        rightLeg.rotation.x = -1.2;
        torso.position.y = 0.7;
        head.position.y = 1.35;
        break;
      case 'chop': {
        const swing = Math.sin(t * 14);
        rightArm.rotation.x = -0.4 - swing * 1.35;
        rightArm.rotation.z = 0.35;
        leftArm.rotation.x = -0.5;
        torso.rotation.x = 0.15 + Math.abs(swing) * 0.12;
        leftLeg.rotation.x = 0.25;
        rightLeg.rotation.x = -0.15;
        break;
      }
      case 'eat':
      case 'drink':
        rightArm.rotation.x = -1.4;
        leftArm.rotation.x = -0.4;
        break;
      case 'photo':
        rightArm.rotation.x = -0.9;
        rightArm.rotation.z = -0.5;
        break;
      case 'sleep':
        root.rotation.z = Math.PI / 2;
        root.position.y = 0.3;
        break;
      case 'cough':
        torso.rotation.x = 0.3 + Math.sin(t * 20) * 0.1;
        break;
      case 'fart':
        torso.rotation.x = -0.15;
        leftLeg.rotation.x = 0.3;
        rightLeg.rotation.x = -0.2;
        root.position.y = Math.sin(t * 15) * 0.02;
        break;
      case 'throw':
        rightArm.rotation.x = -2 + Math.sin(t * 10) * 0.3;
        break;
      case 'splash':
        root.position.y = -0.15 + Math.abs(Math.sin(t * 10)) * 0.08;
        break;
      default:
        head.position.y = 1.72;
        root.rotation.z = 0;
        break;
    }
    if (anim !== 'sit') head.position.y = 1.72;
    if (anim !== 'sleep') root.rotation.z = 0;
    if (zombie) {
      zombie.animate(t, anim === 'walk' || anim === 'tired');
      if (anim !== 'sit' && anim !== 'sleep') {
        const shuffle = anim === 'walk' || anim === 'tired' ? Math.sin(t * 5) : 0;
        // Руки вперёд, одна нога подволакивается
        leftArm.rotation.x = -Math.PI / 2 + Math.sin(t * 2.3) * 0.12;
        rightArm.rotation.x = -Math.PI / 2 + 0.14 + Math.sin(t * 1.9 + 1) * 0.12;
        leftLeg.rotation.x = shuffle * 0.45;
        rightLeg.rotation.x = -shuffle * 0.2;
        torso.rotation.x = 0.16;
        root.position.y = 0;
        root.rotation.z = shuffle ? shuffle * 0.07 : Math.sin(t * 1.4) * 0.04;
      }
    }
  };

  const setEquipment = (g: GameState) => {
    if (hero && hat) hat.visible = !!g.inv.hat;
    backpack.visible = true;
    if (!hero) return;
    const pantMat = (leftLeg.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const pantMatR = (rightLeg.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const camo = g.inv.pants ? 0x5a6848 : 0x3a3a3a;
    pantMat.color.set(camo);
    pantMatR.color.set(camo);
    bodyMat.color.set(g.inv.jacket ? 0x3d4a52 : opts.color ?? 0xb9a176);
    if (g.inv.rain) bodyMat.color.set(0x2f4a58);
    root.traverse((c) => {
      if (!(c as THREE.Mesh).isMesh) return;
      const m = c as THREE.Mesh;
      if (m.name === 'jacketPanel' || m.name === 'collar') {
        m.visible = !!g.inv.jacket || !!g.inv.rain;
        const mat = m.material as THREE.MeshStandardMaterial;
        mat.color.set(g.inv.rain ? 0x2f4a58 : 0x3d4a52);
      }
      if (m.name === 'boot') {
        const mat = m.material as THREE.MeshStandardMaterial;
        if (g.inv.shoe0) mat.color.set(0xc4b090);
        else if (g.inv.shoe1) mat.color.set(0x5a4030);
        else if (g.inv.shoe2) mat.color.set(0x1a1814);
        else mat.color.set(0x2a2420);
      }
    });
  };

  return {
    root,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    body: torso,
    head,
    hat,
    backpack,
    label: labelSpr,
    setAnim,
    setEquipment,
  };
}

export function createDog(): THREE.Group {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.85 });
  const nose = new THREE.MeshStandardMaterial({ color: 0x222018, roughness: 0.7 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.22, 4, 6), white);
  body.rotation.z = Math.PI / 2;
  body.position.set(0.02, 0.22, 0);
  body.castShadow = true;
  g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), white);
  head.position.set(0.22, 0.28, 0);
  g.add(head);
  const snout = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 4), nose);
  snout.position.set(0.3, 0.24, 0);
  g.add(snout);
  for (const [lx, lz] of [
    [-0.1, 0.07],
    [-0.1, -0.07],
    [0.1, 0.07],
    [0.1, -0.07],
  ] as const) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.16, 5), white);
    leg.position.set(lx, 0.08, lz);
    g.add(leg);
  }
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.025, 0.14, 4), white);
  tail.position.set(-0.18, 0.28, 0);
  tail.rotation.z = 0.9;
  g.add(tail);
  g.scale.setScalar(0.85);
  return g;
}

export function createBoar(): THREE.Group {
  const g = new THREE.Group();
  const fur = new THREE.MeshStandardMaterial({ color: 0x2c2118, roughness: 0.95 });
  const bristle = new THREE.MeshStandardMaterial({ color: 0x1a140f, roughness: 1 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x14100c, roughness: 0.9 });
  const tuskMat = new THREE.MeshStandardMaterial({ color: 0xf0e6d0, roughness: 0.45 });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0x1a1008,
    emissive: 0x3a2008,
    emissiveIntensity: 0.15,
  });

  // Туловище кабана — вытянутое, низкое
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.38, 0.55, 6, 10), fur);
  body.rotation.z = Math.PI / 2;
  body.position.set(0.05, 0.48, 0);
  body.scale.set(1, 0.95, 1.05);
  body.castShadow = true;
  g.add(body);

  // Холка / щетина на спине
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.18, 0.12), bristle);
  ridge.position.set(-0.05, 0.78, 0);
  ridge.rotation.z = -0.15;
  g.add(ridge);
  for (let i = 0; i < 5; i++) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.16, 4), bristle);
    spike.position.set(-0.25 + i * 0.14, 0.88, 0);
    spike.rotation.z = -0.2;
    g.add(spike);
  }

  // Голова + длинное рыло
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), fur);
  head.position.set(0.55, 0.42, 0);
  head.scale.set(1.05, 0.9, 1);
  head.castShadow = true;
  g.add(head);

  const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.16, 0.42, 8), dark);
  snout.rotation.z = Math.PI / 2;
  snout.position.set(0.88, 0.34, 0);
  g.add(snout);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), dark);
  nose.position.set(1.08, 0.34, 0);
  nose.scale.set(0.7, 0.85, 1.1);
  g.add(nose);

  const earL = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.18, 5), fur);
  earL.position.set(0.48, 0.62, 0.18);
  earL.rotation.z = -0.4;
  const earR = earL.clone();
  earR.position.z = -0.18;
  g.add(earL, earR);

  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 4), eyeMat);
  eyeL.position.set(0.68, 0.48, 0.18);
  const eyeR = eyeL.clone();
  eyeR.position.z = -0.18;
  g.add(eyeL, eyeR);

  // Клыки наружу — узнаваемый кабан
  const tuskL = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.22, 6), tuskMat);
  tuskL.position.set(0.92, 0.22, 0.12);
  tuskL.rotation.set(0.3, 0, Math.PI / 2.1);
  const tuskR = tuskL.clone();
  tuskR.position.z = -0.12;
  tuskR.rotation.x = -0.3;
  g.add(tuskL, tuskR);

  // Короткие толстые ноги
  for (const [lx, lz] of [
    [-0.28, 0.2],
    [-0.28, -0.2],
    [0.32, 0.2],
    [0.32, -0.2],
  ] as const) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.36, 6), dark);
    leg.position.set(lx, 0.18, lz);
    leg.castShadow = true;
    g.add(leg);
  }

  // Хвостик
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.22, 5), fur);
  tail.position.set(-0.55, 0.5, 0);
  tail.rotation.z = 0.8;
  g.add(tail);

  g.scale.setScalar(0.72);
  return g;
}

/** Мелкая рыжая белка — смотрит вдоль +X */
export function createSquirrel(): THREE.Group {
  const g = new THREE.Group();
  const fur = new THREE.MeshStandardMaterial({ color: 0xc45a28, roughness: 0.88 });
  const belly = new THREE.MeshStandardMaterial({ color: 0xe8c090, roughness: 0.9 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x3a2218, roughness: 0.85 });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.1, 4, 6), fur);
  body.rotation.z = Math.PI / 2;
  body.position.set(0.02, 0.16, 0);
  body.castShadow = true;
  g.add(body);

  const tummy = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 5), belly);
  tummy.position.set(0.04, 0.13, 0);
  tummy.scale.set(1.1, 0.7, 0.85);
  g.add(tummy);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 6), fur);
  head.position.set(0.16, 0.2, 0);
  head.castShadow = true;
  g.add(head);

  const earL = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.05, 4), fur);
  earL.position.set(0.14, 0.27, 0.035);
  const earR = earL.clone();
  earR.position.z = -0.035;
  g.add(earL, earR);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.018, 5, 4), dark);
  nose.position.set(0.21, 0.185, 0);
  g.add(nose);

  for (const [lx, lz] of [
    [-0.04, 0.035],
    [-0.04, -0.035],
    [0.08, 0.035],
    [0.08, -0.035],
  ] as const) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.08, 4), dark);
    leg.position.set(lx, 0.04, lz);
    g.add(leg);
  }

  // Пушистый хвост дугой
  const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.16, 4, 6), fur);
  tail.position.set(-0.14, 0.22, 0);
  tail.rotation.z = -1.05;
  tail.scale.set(1, 1, 0.7);
  g.add(tail);
  const tailTip = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 5), fur);
  tailTip.position.set(-0.22, 0.3, 0);
  g.add(tailTip);

  g.scale.setScalar(0.95);
  return g;
}

/** Бобр ~½ человека, грызёт дерево; смотрит вдоль +X */
export function createBeaver(): THREE.Group {
  const g = new THREE.Group();
  const fur = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.92 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a1a10, roughness: 0.88 });
  const belly = new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.9 });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.28, 5, 8), fur);
  body.rotation.z = Math.PI / 2;
  body.position.set(0.05, 0.32, 0);
  body.castShadow = true;
  g.add(body);

  const tum = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), belly);
  tum.position.set(0.08, 0.26, 0);
  tum.scale.set(1.1, 0.75, 0.9);
  g.add(tum);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), fur);
  head.position.set(0.38, 0.34, 0);
  head.castShadow = true;
  g.add(head);

  const snout = new THREE.Mesh(new THREE.SphereGeometry(0.08, 7, 5), dark);
  snout.position.set(0.5, 0.3, 0);
  snout.scale.set(1.1, 0.75, 0.9);
  g.add(snout);

  const earL = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 5), fur);
  earL.position.set(0.34, 0.46, 0.1);
  const earR = earL.clone();
  earR.position.z = -0.1;
  g.add(earL, earR);

  for (const [lx, lz] of [
    [-0.12, 0.1],
    [-0.12, -0.1],
    [0.2, 0.1],
    [0.2, -0.1],
  ] as const) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.2, 5), dark);
    leg.position.set(lx, 0.1, lz);
    g.add(leg);
  }

  // Плоский бобровый хвост
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.18), dark);
  tail.position.set(-0.32, 0.22, 0);
  tail.rotation.z = -0.15;
  g.add(tail);

  // ~½ роста человека
  g.scale.setScalar(1.25);
  return g;
}
