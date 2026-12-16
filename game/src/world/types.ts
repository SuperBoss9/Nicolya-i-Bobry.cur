export type TerrainKind = 'grass' | 'road' | 'water' | 'swamp';
export type TileObj =
  | null
  | 'tree'
  | 'bush'
  | 'mushroom'
  | 'gnaw'
  | 'log'
  | 'dam'
  | 'camp'
  | 'shelter'
  | 'stump'
  | 'friend'
  | 'fern'
  | 'rock'
  | 'frame';

export type TreeSpecies = 'pine' | 'spruce' | 'birch' | 'oak';

export interface Tile {
  x: number;
  y: number;
  kind: TerrainKind;
  obj: TileObj;
  v: number;
  forest: number;
  seen: boolean;
  photo: boolean;
  foot: boolean;
  footAxis: 'x' | 'y' | null;
  deep: boolean;
  /** Речка / канал — рисуется на карте */
  river: boolean;
  species: TreeSpecies | null;
  scale: number;
  rot: number;
  cleared: boolean;
  /** Край карты — плотная стена леса, не пройти и не прорубить */
  border: boolean;
}

export interface WorldMeta {
  seed: number;
  start: { x: number; y: number };
  goal: { x: number; y: number };
  camp: { x: number; y: number };
  campExit: { x: number; y: number };
  size: number;
}

export interface WorldData {
  tiles: Tile[];
  meta: WorldMeta;
}
