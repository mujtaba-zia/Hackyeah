import * as THREE from "three";
import type { District, Health, Island, Tower, Vec2 } from "../../shared/types";
import type { RenderAssets } from "./assets";
import { BatchSet, ModelBatch, type BatchHit } from "./batch";
import { GROUND_LIFT } from "./towers";

/** The kit's plaza and nursery are modelled at these radii and scaled to the district's. */
const PLAZA_MODEL_RADIUS = 3;
const NURSERY_MODEL_RADIUS = 2;
/** The town hall's door, relative to its centre: on the side that faces the viewer. */
const HALL_DOOR = { x: 0.15, z: 1.75 };
/** Footpaths run from the plaza to the hall, to the nursery, and to towers within this distance of it. */
const PATH_REACH = 8.2;
const PATH_WIDTH = { hall: 0.95, nursery: 0.8, tower: 0.55 } as const;
/** How far from a tower's centre, and from the waystation's, a footpath stops. */
const TOWER_GAP = 0.7;
const WAYSTATION_GAP = 1.9;
const UP = new THREE.Vector3(0, 1, 0);

/** A strip of trodden ground between two points. */
export interface Footpath {
  from: Vec2;
  to: Vec2;
  width: number;
}

/** The strip from one place towards another, stopping `fromGap` and `toGap` short of their centres; null when nothing is left of it. */
function footpath(from: Vec2, to: Vec2, fromGap: number, toGap: number, width: number): Footpath | null {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const span = Math.hypot(dx, dz);
  if (span - fromGap - toGap <= 0.2) return null;
  return {
    from: { x: from.x + (dx / span) * fromGap, z: from.z + (dz / span) * fromGap },
    to: { x: to.x - (dx / span) * toGap, z: to.z - (dz / span) * toGap },
    width,
  };
}

/** A district's footpaths: from its plaza to the town hall's door, to the nursery, and to each of its towers within reach. */
export function districtFootpaths(district: District, towers: readonly Tower[]): Footpath[] {
  const plaza = district.plaza.center;
  const reach = district.plaza.radius;
  const paths = [
    footpath(plaza, { x: district.hq.x + HALL_DOOR.x, z: district.hq.z + HALL_DOOR.z }, reach, 0, PATH_WIDTH.hall),
    footpath(plaza, district.nursery.center, reach, district.nursery.radius, PATH_WIDTH.nursery),
  ];
  for (const tower of towers) {
    if (Math.hypot(tower.position.x - plaza.x, tower.position.z - plaza.z) > PATH_REACH) continue;
    paths.push(footpath(plaza, tower.position, reach, TOWER_GAP, PATH_WIDTH.tower));
  }
  return paths.filter((path) => path !== null);
}

/** The outskirts island's footpaths: from the waystation at its centre to each tower within reach. */
export function outskirtsFootpaths(island: Island, towers: readonly Tower[]): Footpath[] {
  const centre = { x: island.origin.x + island.size.x / 2, z: island.origin.z + island.size.z / 2 };
  return towers
    .filter((tower) => Math.hypot(tower.position.x - centre.x, tower.position.z - centre.z) <= PATH_REACH)
    .map((tower) => footpath(centre, tower.position, WAYSTATION_GAP, TOWER_GAP, PATH_WIDTH.tower))
    .filter((path) => path !== null);
}

/** Town halls, plazas, nurseries and the footpaths between them, and the waystation on the outskirts. */
export class DistrictLayer {
  readonly group = new THREE.Group();
  private readonly halls: BatchSet<Health>;
  private readonly plazas: ModelBatch;
  private readonly nurseries: ModelBatch;
  private readonly waystations: ModelBatch;
  private readonly paths: ModelBatch;
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();

  constructor(assets: RenderAssets) {
    const solid = { castShadow: true, receiveShadow: true };
    this.halls = new BatchSet<Health>(
      (health) => new ModelBatch(assets.kit.parts("hq", { Accent: assets.accentMaterials[health] }), solid),
    );
    this.plazas = new ModelBatch(assets.kit.parts("plaza"), solid);
    this.nurseries = new ModelBatch(assets.kit.parts("nursery"), solid);
    this.waystations = new ModelBatch(assets.kit.parts("waystation"), solid);
    this.paths = new ModelBatch([{ geometry: assets.pathGeometry, material: assets.pathMaterial }], { receiveShadow: true });
    this.group.add(this.paths.group, this.halls.group, this.plazas.group, this.nurseries.group, this.waystations.group);
  }

  update(districts: readonly District[], islands: readonly Island[], towers: readonly Tower[]): void {
    const towersByIsland = new Map<string, Tower[]>();
    for (const tower of towers) {
      const list = towersByIsland.get(tower.islandId);
      if (list) list.push(tower);
      else towersByIsland.set(tower.islandId, [tower]);
    }
    this.halls.begin();
    this.plazas.begin();
    this.nurseries.begin();
    this.waystations.begin();
    this.paths.begin();
    for (const district of districts) {
      const plaza = district.plaza.center;
      const nursery = district.nursery.center;
      this.matrix.makeTranslation(district.hq.x, GROUND_LIFT, district.hq.z);
      this.halls.add(district.health, district.id, this.matrix);
      const plazaScale = district.plaza.radius / PLAZA_MODEL_RADIUS;
      this.matrix.makeScale(plazaScale, plazaScale, plazaScale).setPosition(plaza.x, GROUND_LIFT, plaza.z);
      this.plazas.add(district.id, this.matrix);
      // The nursery's gate is modelled facing +z; turn it to face the plaza it opens onto.
      this.turn.setFromAxisAngle(UP, Math.atan2(plaza.x - nursery.x, plaza.z - nursery.z));
      this.matrix.compose(
        this.position.set(nursery.x, GROUND_LIFT, nursery.z),
        this.turn,
        this.scale.setScalar(district.nursery.radius / NURSERY_MODEL_RADIUS),
      );
      this.nurseries.add(district.id, this.matrix);

      for (const path of districtFootpaths(district, towersByIsland.get(district.id) ?? [])) this.lay(district.id, path);
    }
    for (const island of islands) {
      if (island.kind !== "outskirts") continue;
      const centre = { x: island.origin.x + island.size.x / 2, z: island.origin.z + island.size.z / 2 };
      this.matrix.makeTranslation(centre.x, GROUND_LIFT, centre.z);
      this.waystations.add(island.id, this.matrix);
      for (const path of outskirtsFootpaths(island, towersByIsland.get(island.id) ?? [])) this.lay(island.id, path);
    }
    this.halls.end();
    this.plazas.end();
    this.nurseries.end();
    this.waystations.end();
    this.paths.end();
  }

  /** The district whose town hall the ray hits. Its ground is picked separately, by position. */
  pick(raycaster: THREE.Raycaster, hits: THREE.Intersection[]): BatchHit | null {
    return this.halls.pick(raycaster, hits);
  }

  dispose(): void {
    this.halls.dispose();
    this.plazas.dispose();
    this.nurseries.dispose();
    this.waystations.dispose();
    this.paths.dispose();
    this.group.removeFromParent();
  }

  private lay(id: string, { from, to, width }: Footpath): void {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    this.matrix.compose(
      this.position.set((from.x + to.x) / 2, GROUND_LIFT + 0.012, (from.z + to.z) / 2),
      this.turn.setFromAxisAngle(UP, Math.atan2(-dz, dx)),
      this.scale.set(Math.hypot(dx, dz), 1, width),
    );
    this.paths.add(id, this.matrix);
  }
}
