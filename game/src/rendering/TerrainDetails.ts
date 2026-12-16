import * as THREE from 'three';
import { mats } from './materials';
import { RNG } from '../utils/rng';
import { trailDirections, type Tile, type WorldData } from '../world/types';

function soilMaterial(): THREE.MeshStandardMaterial {
  const size = 96;
  const rng = new RNG(217);
  const pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const grit = rng.range(0.71, 1.1);
    pixels[i] = 163 * grit;
    pixels[i + 1] = 127 * grit;
    pixels[i + 2] = 87 * grit;
    pixels[i + 3] = 255;
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.98 });
}

function trails(group: THREE.Group, world: WorldData, cell: number) {
  const vertices: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const addStrip = (tile: Tile, points: THREE.Vector2[], capStart: boolean, capEnd: boolean) => {
    const c = new THREE.Vector2(tile.x * cell, tile.y * cell);
    const rng = new RNG((tile.x * 61_331) ^ (tile.y * 213_139) ^ world.meta.seed);
    const start = vertices.length / 3;
    points.forEach((p, i) => {
      const direction = points[Math.min(i + 1, points.length - 1)].clone().sub(points[Math.max(0, i - 1)]).normalize();
      const taper = (i === 0 && capStart) || (i === points.length - 1 && capEnd);
      const edge = i === 0 || i === points.length - 1;
      const width = taper ? 0.035 : edge ? 0.158 : rng.range(0.135, 0.214);
      for (const side of [-1, 1]) {
        const x = c.x + (p.x - direction.y * width * side) * cell;
        const z = c.y + (p.y + direction.x * width * side) * cell;
        vertices.push(x, 0.024, z);
        uvs.push(x * 0.87, z * 0.87);
      }
      if (i) {
        const j = start + i * 2;
        indices.push(j - 2, j - 1, j, j - 1, j + 1, j);
      }
    });
  };
  for (const t of world.tiles) {
    if (!t.foot) continue;
    const edges = trailDirections.filter(([, , bit]) => t.trailLinks & bit)
      .map(([dx, dy]) => new THREE.Vector2(dx * 0.502, dy * 0.502));
    const center = new THREE.Vector2();
    if (edges.length === 2) {
      const curve = new THREE.QuadraticBezierCurve(edges[0], center, edges[1]);
      addStrip(t, curve.getPoints(8), false, false);
    } else {
      for (const edge of edges) {
        const start = edges.length === 1 ? edge.clone().multiplyScalar(-0.49) : center.clone();
        const end = edge;
        addStrip(t, new THREE.LineCurve(start, end).getPoints(5), edges.length === 1, false);
      }
    }
  }
  if (!indices.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, soilMaterial());
  mesh.receiveShadow = true;
  group.add(mesh);
}

export function addTerrainDetails(group: THREE.Group, world: WorldData, cell: number) {
  trails(group, world, cell);
  const swamp = world.tiles.filter((t) => t.kind === 'swamp');
  if (!swamp.length) return;

  const rng = new RNG(world.meta.seed ^ 0x51f45f21);
  const poolGeometry = new THREE.CircleGeometry(1, 11);
  const poolPositions = poolGeometry.getAttribute('position');
  for (let i = 1; i < poolPositions.count - 1; i++) {
    const jitter = rng.range(0.72, 1.16);
    poolPositions.setXY(i, poolPositions.getX(i) * jitter, poolPositions.getY(i) * jitter);
  }
  poolGeometry.rotateX(-Math.PI / 2);
  const reedsGeometry = new THREE.BufferGeometry();
  const reeds: number[] = [];
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    const x = Math.cos(a) * rng.range(0.025, 0.15);
    const z = Math.sin(a) * rng.range(0.025, 0.15);
    reeds.push(x - 0.04, 0, z, x + 0.045, 0, z + 0.03, x * 2.1, rng.range(0.33, 0.71), z * 2.1);
  }
  reedsGeometry.setAttribute('position', new THREE.Float32BufferAttribute(reeds, 3));
  reedsGeometry.computeVertexNormals();
  const pools = new THREE.InstancedMesh(poolGeometry, mats.peatPool, swamp.length);
  const sedge = new THREE.InstancedMesh(reedsGeometry, mats.sedge, swamp.length);
  const humps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.26, 7, 4), mats.swampMoss, swamp.length);
  const dummy = new THREE.Object3D();
  let poolCount = 0;
  let tuftCount = 0;
  for (const t of swamp) {
    if (!t.foot && rng.chance(0.68)) {
      dummy.position.set(t.x * cell + rng.range(-0.23, 0.23), 0.013, t.y * cell + rng.range(-0.22, 0.22));
      dummy.scale.set(rng.range(0.30, 0.85), 1, rng.range(0.21, 0.55));
      dummy.rotation.y = rng.range(0, Math.PI);
      dummy.updateMatrix();
      pools.setMatrixAt(poolCount++, dummy.matrix);
    }
    if (!rng.chance(t.foot ? 0.22 : 0.45)) continue;
    const dx = (rng.chance(0.5) ? 1 : -1) * rng.range(0.31, 0.59);
    const dz = rng.range(-0.57, 0.57);
    dummy.position.set(t.x * cell + dx, 0.048, t.y * cell + dz);
    dummy.rotation.y = rng.range(0, Math.PI * 2);
    dummy.scale.set(rng.range(0.65, 1.25), rng.range(0.61, 1.22), rng.range(0.74, 1.23));
    dummy.updateMatrix();
    sedge.setMatrixAt(tuftCount, dummy.matrix);
    dummy.scale.set(1, 0.43, 0.78);
    dummy.updateMatrix();
    humps.setMatrixAt(tuftCount++, dummy.matrix);
  }
  pools.count = poolCount;
  sedge.count = humps.count = tuftCount;
  for (const mesh of [pools, sedge, humps]) {
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}
