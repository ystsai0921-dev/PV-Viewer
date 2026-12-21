import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { CadControls } from '../controls/CadControls';
import type { CadModelData, CadEntity, SelectedCadObject } from '../../types/cad';

export interface MeasureResult {
  p1: [number, number, number];
  p2: [number, number, number];
  distance: number;
  dx: number;
  dy: number;
  dz: number;
}

export interface MeasureHoverState {
  screenX: number;
  screenY: number;
  snapped: boolean;
  snapType?: 'endpoint' | 'midpoint' | 'center' | 'vertex';
  orthoAxis?: 'H' | 'V' | null;
  liveDistance?: number;
  dx?: number;
  dy?: number;
  dz?: number;
}

export interface SceneManagerCallbacks {
  onObjectSelected: (obj: SelectedCadObject | null) => void;
  onSelectionCountChange?: (count: number) => void;
  onContextMenuOpen: (clientX: number, clientY: number, obj: SelectedCadObject | null) => void;
  onMeasureResult?: (result: MeasureResult | null) => void;
  onMeasureHover?: (state: MeasureHoverState | null) => void;
  onZoomWindowChange?: (rect: { left: number; top: number; width: number; height: number } | null) => void;
  onSelectBoxChange?: (rect: { left: number; top: number; width: number; height: number; crossing: boolean } | null) => void;
  onPrintWindowChange?: (rect: { left: number; top: number; width: number; height: number } | null) => void;
  onPrintWindowComplete?: (rect: { left: number; top: number; width: number; height: number }) => void;
  onModeExit?: () => void;
}

export class CadSceneManager {
  public container: HTMLElement;
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public orthoCamera: THREE.OrthographicCamera;
  public activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  public renderer: THREE.WebGLRenderer;
  public controls: CadControls;

  // Groups
  public modelGroup: THREE.Group;
  public layerGroups: Map<string, THREE.Group> = new Map();
  public helpersGroup: THREE.Group;
  public measurementGroup: THREE.Group;

  // Helpers
  private gridHelper: THREE.GridHelper | null = null;
  private globalGridHelper: THREE.GridHelper | null = null;
  private axesHelper: THREE.AxesHelper | null = null;

  // State
  private isOrtho = false;
  private animId: number | null = null;
  private needsRender = true;
  private lastCamSig = '';
  private selectedMesh: THREE.Object3D | null = null;
  private selectedEntities: Map<string, CadEntity> = new Map();
  private highlightOverlay: THREE.Object3D | null = null;
  private highlightGroup: THREE.Group = new THREE.Group();
  private originalMaterials: Map<THREE.Object3D, THREE.Material | THREE.Material[]> = new Map();
  private highlightMaterial = new THREE.MeshBasicMaterial({
    color: 0x00ffff,
    wireframe: true,
    depthTest: false
  });
  private highlightLineMaterial = new THREE.LineDashedMaterial({
    color: 0x00ffff,
    dashSize: 2,
    gapSize: 1.5,
    depthTest: false
  });

  // Section clipping plane
  public clippingPlane: THREE.Plane;
  public clippingEnabled = false;

  // Measure tool state
  public isMeasureMode = false;
  private measurePoints: THREE.Vector3[] = [];
  private measurePreviewLine: THREE.Line | null = null;
  private snapPoints: { pos: THREE.Vector3; type: 'endpoint' | 'midpoint' | 'center' | 'vertex' }[] = [];
  private snapPointsDirty = false;
  private cachedModelBox: THREE.Box3 | null = null;

  private callbacks: SceneManagerCallbacks;
  public currentModelData: CadModelData | null = null;
  public initialView: 'front' | 'iso' = 'iso';
  public currentTheme: 'dark' | 'light' | 'christmas' | 'christmas-light' | 'cny' | 'cny-light' | 'mothersday' | 'mothersday-light' | 'fathersday' | 'fathersday-light' | 'national' | 'national-light' = 'dark';

  private resizeObserver: ResizeObserver | null = null;

  constructor(container: HTMLElement, callbacks: SceneManagerCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    // Clear any previous child elements to prevent duplicate stacked canvases
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }

    // 1. Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1f1515); // Dried-rose dark CAD background

    // 2. Cameras
    const width = container.clientWidth || window.innerWidth;
    const height = Math.max(container.clientHeight || window.innerHeight, 1);
    const aspect = width / height;
    this.camera = new THREE.PerspectiveCamera(45, aspect, 0.1, 1000000);
    this.camera.position.set(200, 200, 200);

    const frustumSize = 300;
    this.orthoCamera = new THREE.OrthographicCamera(
      (-frustumSize * aspect) / 2,
      (frustumSize * aspect) / 2,
      frustumSize / 2,
      -frustumSize / 2,
      0.1,
      1000000
    );
    this.orthoCamera.position.set(200, 200, 200);
    this.activeCamera = this.camera;

    // 3. Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.localClippingEnabled = true;
    this.renderer.domElement.style.position = 'absolute';
    this.renderer.domElement.style.top = '0';
    this.renderer.domElement.style.left = '0';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    container.appendChild(this.renderer.domElement);

    // 4. Lights
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x1e293b, 0.8);
    this.scene.add(hemiLight);

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(ambientLight);

    const dirLight1 = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight1.position.set(100, 300, 200);
    this.scene.add(dirLight1);

    const dirLight2 = new THREE.DirectionalLight(0xffffff, 0.4);
    dirLight2.position.set(-100, -200, -100);
    this.scene.add(dirLight2);

    // 5. Hierarchy groups
    this.modelGroup = new THREE.Group();
    this.scene.add(this.modelGroup);

    this.helpersGroup = new THREE.Group();
    this.helpersGroup.visible = false;
    this.scene.add(this.helpersGroup);

    this.measurementGroup = new THREE.Group();
    this.scene.add(this.measurementGroup);

    this.highlightGroup.renderOrder = 999;
    this.scene.add(this.highlightGroup);

    // 6. Grid and Axes
    this.gridHelper = new THREE.GridHelper(500, 50, 0x1f487a, 0x102640);
    this.gridHelper.rotation.x = Math.PI / 2; // XY CAD plane orientation
    this.helpersGroup.add(this.gridHelper);

    this.axesHelper = new THREE.AxesHelper(50);
    this.helpersGroup.add(this.axesHelper);

    // 7. Clipping plane
    this.clippingPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);

    // 8. Custom CAD Controls
    this.controls = new CadControls({
      domElement: this.renderer.domElement,
      camera: this.activeCamera,
      onSelect: this.handleSelect,
      onContextMenu: this.handleContextMenu,
      onZoomWindowChange: (rect) => this.callbacks.onZoomWindowChange?.(rect),
      onSelectBoxChange: (rect) => this.callbacks.onSelectBoxChange?.(rect),
      onSelectBoxComplete: (rect, additive) => this.handleSelectBoxComplete(rect, additive),
      onPrintWindowChange: (rect) => this.callbacks.onPrintWindowChange?.(rect),
      onPrintWindowComplete: (rect) => this.callbacks.onPrintWindowComplete?.(rect),
      onModeExit: () => this.callbacks.onModeExit?.(),
      onHoverMove: this.handleMeasureHover
    });

    // 9. Resize Observer for flexible container layout
    try {
      this.resizeObserver = new ResizeObserver(() => {
        this.onWindowResize();
      });
      this.resizeObserver.observe(this.container);
    } catch {
      window.addEventListener('resize', this.onWindowResize);
    }

    this.startRenderLoop();
  }

  public requestRender = () => {
    this.needsRender = true;
  };

  private getCameraSignature(): string {
    const c = this.activeCamera;
    const z = (c as THREE.OrthographicCamera).zoom ?? 1;
    return `${c.position.x.toFixed(4)},${c.position.y.toFixed(4)},${c.position.z.toFixed(4)}|${c.quaternion.x.toFixed(5)},${c.quaternion.y.toFixed(5)},${c.quaternion.z.toFixed(5)},${c.quaternion.w.toFixed(5)}|${z.toFixed(5)}|${this.isOrtho}`;
  }

  private startRenderLoop = () => {
    const loop = () => {
      const sig = this.getCameraSignature();
      if (this.needsRender || sig !== this.lastCamSig) {
        this.lastCamSig = sig;
        this.needsRender = false;
        this.renderer.render(this.scene, this.activeCamera);
      }
      this.animId = requestAnimationFrame(loop);
    };
    loop();
  };

  private onWindowResize = () => {
    if (!this.container) return;
    const width = this.container.clientWidth;
    const height = Math.max(this.container.clientHeight, 1);
    const aspect = width / height;

    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    const frustum = 300;
    this.orthoCamera.left = (-frustum * aspect) / 2;
    this.orthoCamera.right = (frustum * aspect) / 2;
    this.orthoCamera.top = frustum / 2;
    this.orthoCamera.bottom = -frustum / 2;
    this.orthoCamera.updateProjectionMatrix();

    this.renderer.setSize(width, height);
    this.needsRender = true;
  };

  private projectToScreen(pt: THREE.Vector3): { x: number; y: number } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = pt.clone().project(this.activeCamera);
    return {
      x: ((v.x + 1) / 2) * rect.width,
      y: ((-v.y + 1) / 2) * rect.height
    };
  }

  private resolveMeasureTarget(
    e: MouseEvent | PointerEvent,
    raycaster: THREE.Raycaster
  ): { point: THREE.Vector3; snapped: boolean; snapType?: 'endpoint' | 'midpoint' | 'center' | 'vertex'; orthoAxis?: 'H' | 'V' | null } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    // 1. Check screen-space snap points (endpoints, midpoints, centers, vertices) within 14px
    let bestSnap: { pos: THREE.Vector3; type: 'endpoint' | 'midpoint' | 'center' | 'vertex'; distPx: number } | null = null;
    const maxSnapPx = 14;
    const v = new THREE.Vector3();

    for (let i = 0; i < this.snapPoints.length; i++) {
      const sp = this.snapPoints[i];
      v.copy(sp.pos).project(this.activeCamera);
      if (v.z < -1 || v.z > 1) continue;
      const sx = ((v.x + 1) / 2) * rect.width;
      const sy = ((-v.y + 1) / 2) * rect.height;
      const d = Math.hypot(sx - mouseX, sy - mouseY);
      if (d <= maxSnapPx && (!bestSnap || d < bestSnap.distPx)) {
        bestSnap = { pos: sp.pos, type: sp.type, distPx: d };
      }
    }

    let pt: THREE.Vector3 | null = null;
    let snapped = false;
    let snapType: 'endpoint' | 'midpoint' | 'center' | 'vertex' | undefined;

    if (bestSnap) {
      pt = bestSnap.pos.clone();
      snapped = true;
      snapType = bestSnap.type;
    } else {
      const intersects = raycaster.intersectObjects(this.modelGroup.children, true);
      if (intersects.length > 0) {
        pt = intersects[0].point.clone();
      } else {
        const refZ = this.measurePoints.length === 1 ? this.measurePoints[0].z : 0;
        const groundPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -refZ);
        const target = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(groundPlane, target)) {
          pt = target;
        }
      }
    }

    if (!pt) {
      pt = new THREE.Vector3();
    }

    // 2. Horizontal / Vertical Ortho lock when 1st point is placed
    let orthoAxis: 'H' | 'V' | null = null;
    if (this.measurePoints.length === 1) {
      const p1 = this.measurePoints[0];
      const s1 = this.projectToScreen(p1);
      const s2 = this.projectToScreen(pt);
      const dxPx = Math.abs(s2.x - s1.x);
      const dyPx = Math.abs(s2.y - s1.y);

      const forceOrtho = e.shiftKey;
      const nearH = dyPx <= 14 && dxPx > 6;
      const nearV = dxPx <= 14 && dyPx > 6;

      if ((!snapped && (nearH || nearV)) || forceOrtho) {
        if (dxPx >= dyPx) {
          pt.y = p1.y;
          pt.z = p1.z;
          orthoAxis = 'H';
        } else {
          pt.x = p1.x;
          pt.z = p1.z;
          orthoAxis = 'V';
        }
      }
    }

    return { point: pt, snapped, snapType, orthoAxis };
  }

  private handleMeasureHover = (e: PointerEvent, raycaster: THREE.Raycaster) => {
    if (!this.isMeasureMode) return;

    const resolved = this.resolveMeasureTarget(e, raycaster);
    const screen = this.projectToScreen(resolved.point);

    // Update live rubber-band line when 1 point is active
    if (this.measurePoints.length === 1) {
      const p1 = this.measurePoints[0];
      const p2 = resolved.point;
      if (!this.measurePreviewLine) {
        const g = new THREE.BufferGeometry().setFromPoints([p1, p2]);
        const m = new THREE.LineDashedMaterial({
          color: resolved.orthoAxis ? 0x38bdf8 : 0xfbbf24,
          dashSize: 4,
          gapSize: 2,
          depthTest: false
        });
        this.measurePreviewLine = new THREE.Line(g, m);
        this.measurementGroup.add(this.measurePreviewLine);
      } else {
        this.measurePreviewLine.geometry.setFromPoints([p1, p2]);
        (this.measurePreviewLine.material as THREE.LineDashedMaterial).color.setHex(
          resolved.orthoAxis ? 0x38bdf8 : 0xfbbf24
        );
      }
      this.measurePreviewLine.computeLineDistances();
      this.needsRender = true;

      const liveDistance = p1.distanceTo(p2);
      this.callbacks.onMeasureHover?.({
        screenX: screen.x,
        screenY: screen.y,
        snapped: resolved.snapped,
        snapType: resolved.snapType,
        orthoAxis: resolved.orthoAxis,
        liveDistance,
        dx: Math.abs(p2.x - p1.x),
        dy: Math.abs(p2.y - p1.y),
        dz: Math.abs(p2.z - p1.z)
      });
    } else {
      if (this.measurePreviewLine) {
        this.measurementGroup.remove(this.measurePreviewLine);
        this.measurePreviewLine = null;
      }
      this.callbacks.onMeasureHover?.({
        screenX: screen.x,
        screenY: screen.y,
        snapped: resolved.snapped,
        snapType: resolved.snapType,
        orthoAxis: null
      });
    }
  };

  private handleSelect = (e: MouseEvent, raycaster: THREE.Raycaster) => {
    // If in measurement mode, left click picks snapped/ortho measurement points
    if (this.isMeasureMode) {
      const resolved = this.resolveMeasureTarget(e, raycaster);
      this.addMeasurePoint(resolved.point);
      return;
    }

    const isMultiMode = this.controls.interactionMode === 'boxselect' || e.shiftKey || e.ctrlKey;
    const intersects = raycaster.intersectObjects(this.modelGroup.children, true);
    if (intersects.length > 0) {
      const hit = intersects[0];
      let batchedEntity: CadEntity | undefined;
      if (hit.object.userData?.isBatchedLines && hit.index !== undefined) {
        batchedEntity = this.findEntityInBatch(hit.object.userData.entityRanges, Math.floor(hit.index / 2));
      } else if ((hit.object.userData?.isBatchedFaces || hit.object.userData?.isBatchedText) && hit.faceIndex !== undefined && hit.faceIndex !== null) {
        batchedEntity = this.findEntityInBatch(hit.object.userData.entityRanges, hit.faceIndex);
      }

      if (batchedEntity) {
        if (isMultiMode) {
          this.toggleSelectedEntity(batchedEntity, hit.point);
        } else {
          this.selectBatchedEntity(batchedEntity, hit.point);
        }
        return;
      }

      let topObj: THREE.Object3D | null = hit.object;
      while (topObj && !topObj.userData?.cadEntity && topObj.parent !== this.modelGroup && topObj.parent) {
        topObj = topObj.parent;
      }
      const targetObj = topObj || hit.object;
      const cadEnt = targetObj.userData?.cadEntity as CadEntity | undefined;
      if (isMultiMode && cadEnt) {
        this.toggleSelectedEntity(cadEnt, hit.point);
      } else {
        this.selectObject(targetObj, hit.point);
      }
    } else if (!isMultiMode || this.controls.interactionMode === 'boxselect') {
      this.clearSelection();
    }
  };

  private findEntityInBatch(
    ranges: { endSeg: number; entity: CadEntity }[] | undefined,
    segIdx: number
  ): CadEntity | undefined {
    if (!ranges || ranges.length === 0) return undefined;
    let lo = 0;
    let hi = ranges.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (segIdx < ranges[mid].endSeg) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
    return segIdx < ranges[lo].endSeg ? ranges[lo].entity : undefined;
  }

  private entityToSelectedInfo(entity: CadEntity, hitPoint?: THREE.Vector3): SelectedCadObject {
    const pos: [number, number, number] | undefined = hitPoint
      ? [hitPoint.x, hitPoint.y, hitPoint.z]
      : entity.start || entity.center || entity.insert || entity.points?.[0] || entity.vertices?.[0];
    return {
      id: entity.id,
      type: entity.type,
      layer: entity.layer || '0',
      color: entity.color || '#ffffff',
      color_bylayer: entity.color_bylayer,
      linetype: entity.linetype,
      position: pos,
      dimensions: {
        radius: entity.radius,
        verticesCount: entity.points?.length || entity.vertices?.length
      },
      details: { ...entity }
    };
  }

  private getEntitySamplePoints(entity: CadEntity): [number, number, number][] {
    if (entity.type === 'LINE' && entity.start && entity.end) {
      return [entity.start, entity.end];
    }
    if (entity.type === 'CIRCLE' && entity.center && entity.radius !== undefined) {
      const pts: [number, number, number][] = [];
      const [cx, cy, cz] = entity.center;
      const segs = 24;
      for (let i = 0; i <= segs; i++) {
        const th = (i / segs) * Math.PI * 2;
        pts.push([cx + entity.radius * Math.cos(th), cy + entity.radius * Math.sin(th), cz]);
      }
      return pts;
    }
    if (entity.type === 'ARC' && entity.center && entity.radius !== undefined) {
      const pts: [number, number, number][] = [];
      const [cx, cy, cz] = entity.center;
      const s = ((entity.start_angle ?? 0) * Math.PI) / 180;
      const e = ((entity.end_angle ?? 360) * Math.PI) / 180;
      let sweep = e - s;
      if (sweep < 0) sweep = ((sweep % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const segs = 16;
      for (let i = 0; i <= segs; i++) {
        const th = s + (i / segs) * sweep;
        pts.push([cx + entity.radius * Math.cos(th), cy + entity.radius * Math.sin(th), cz]);
      }
      return pts;
    }
    if (entity.points && entity.points.length > 0) {
      return entity.points;
    }
    if (entity.vertices && entity.vertices.length > 0) {
      return entity.vertices;
    }
    if (entity.paths && entity.paths.length > 0) {
      return entity.paths[0];
    }
    if (entity.insert) {
      return [entity.insert];
    }
    if (entity.min && entity.max) {
      return [entity.min, entity.max];
    }
    return [];
  }

  private rebuildMultiHighlight() {
    while (this.highlightGroup.children.length > 0) {
      const child = this.highlightGroup.children[0] as THREE.LineSegments;
      child.geometry?.dispose();
      this.highlightGroup.remove(child);
    }
    if (this.selectedEntities.size === 0) {
      this.needsRender = true;
      return;
    }
    const segPos: number[] = [];
    this.selectedEntities.forEach((entity) => {
      const pts = this.getEntitySamplePoints(entity);
      if (pts.length >= 2) {
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          segPos.push(a[0], a[1], a[2] || 0, b[0], b[1], b[2] || 0);
        }
        if (entity.is_closed && pts.length >= 3) {
          const a = pts[pts.length - 1];
          const b = pts[0];
          segPos.push(a[0], a[1], a[2] || 0, b[0], b[1], b[2] || 0);
        }
      } else if (pts.length === 1) {
        const [x, y, z] = pts[0];
        const d = Math.max(1, (entity.height || 5) * 0.4);
        segPos.push(x - d, y, z || 0, x + d, y, z || 0);
        segPos.push(x, y - d, z || 0, x, y + d, z || 0);
      }
    });
    if (segPos.length >= 6) {
      const diag = this.cachedModelBox ? this.cachedModelBox.getSize(new THREE.Vector3()).length() : 200;
      const dotUnit = Math.max(0.05, diag * 0.003);
      this.highlightLineMaterial.dashSize = dotUnit;
      this.highlightLineMaterial.gapSize = dotUnit * 0.9;
      this.highlightLineMaterial.needsUpdate = true;

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(segPos, 3));
      const lines = new THREE.LineSegments(geom, this.highlightLineMaterial);
      lines.computeLineDistances();
      lines.renderOrder = 999;
      this.highlightGroup.add(lines);
    }
    this.needsRender = true;
  }

  private toggleSelectedEntity(entity: CadEntity, hitPoint?: THREE.Vector3) {
    if (this.selectedEntities.has(entity.id)) {
      this.selectedEntities.delete(entity.id);
    } else {
      this.selectedEntities.set(entity.id, entity);
    }
    this.rebuildMultiHighlight();
    this.callbacks.onSelectionCountChange?.(this.selectedEntities.size);
    if (this.selectedEntities.size === 0) {
      this.callbacks.onObjectSelected(null);
    } else {
      const last = Array.from(this.selectedEntities.values()).pop()!;
      this.callbacks.onObjectSelected(this.entityToSelectedInfo(last, hitPoint));
    }
  }

  private handleSelectBoxComplete(
    rect: { left: number; top: number; width: number; height: number; crossing: boolean },
    additive: boolean
  ) {
    if (!this.currentModelData) return;
    const domW = this.renderer.domElement.clientWidth || 1;
    const domH = this.renderer.domElement.clientHeight || 1;
    const ndcMinX = (rect.left / domW) * 2 - 1;
    const ndcMaxX = ((rect.left + rect.width) / domW) * 2 - 1;
    const ndcMaxY = -((rect.top / domH) * 2 - 1);
    const ndcMinY = -(((rect.top + rect.height) / domH) * 2 - 1);

    if (!additive) {
      this.clearSelection();
    }

    this.activeCamera.updateMatrixWorld();
    const tmpV = new THREE.Vector3();
    const ents = this.currentModelData.entities;
    const allLists = [
      ents.lines || [],
      ents.circles || [],
      ents.arcs || [],
      ents.polylines || [],
      ents.faces_3d || [],
      ents.texts || [],
      ents.hatches || []
    ];

    for (const list of allLists) {
      for (const entity of list) {
        const grp = this.layerGroups.get(entity.layer || '0');
        if (grp && !grp.visible) continue;
        const pts = this.getEntitySamplePoints(entity);
        if (!pts.length) continue;

        let allInside = true;
        let anyInside = false;
        let eMinX = Infinity, eMaxX = -Infinity, eMinY = Infinity, eMaxY = -Infinity;

        for (let i = 0; i < pts.length; i++) {
          tmpV.set(pts[i][0], pts[i][1], pts[i][2] || 0).project(this.activeCamera);
          if (tmpV.x < eMinX) eMinX = tmpV.x;
          if (tmpV.x > eMaxX) eMaxX = tmpV.x;
          if (tmpV.y < eMinY) eMinY = tmpV.y;
          if (tmpV.y > eMaxY) eMaxY = tmpV.y;

          const inside = tmpV.x >= ndcMinX && tmpV.x <= ndcMaxX && tmpV.y >= ndcMinY && tmpV.y <= ndcMaxY;
          if (inside) anyInside = true;
          else allInside = false;
        }

        const bboxOverlaps = eMaxX >= ndcMinX && eMinX <= ndcMaxX && eMaxY >= ndcMinY && eMinY <= ndcMaxY;
        const matched = rect.crossing ? (anyInside || bboxOverlaps) : allInside;
        if (matched) {
          this.selectedEntities.set(entity.id, entity);
        }
      }
    }

    this.rebuildMultiHighlight();
    this.callbacks.onSelectionCountChange?.(this.selectedEntities.size);
    if (this.selectedEntities.size > 0) {
      const last = Array.from(this.selectedEntities.values()).pop()!;
      this.callbacks.onObjectSelected(this.entityToSelectedInfo(last));
    } else {
      this.callbacks.onObjectSelected(null);
    }
  }

  private selectBatchedEntity(entity: CadEntity, hitPoint: THREE.Vector3) {
    this.clearSelection();
    this.selectedEntities.set(entity.id, entity);
    this.rebuildMultiHighlight();
    this.callbacks.onSelectionCountChange?.(1);
    this.callbacks.onObjectSelected(this.entityToSelectedInfo(entity, hitPoint));
  }

  public setMeasureMode(enabled: boolean) {
    this.isMeasureMode = enabled;
    if (enabled && this.snapPointsDirty && this.currentModelData) {
      this.buildSnapPoints(this.currentModelData);
      this.snapPointsDirty = false;
    }
    if (!enabled) {
      this.clearMeasurement();
      this.callbacks.onMeasureHover?.(null);
    }
  }

  public clearMeasurement() {
    this.measurePoints = [];
    this.measurePreviewLine = null;
    while (this.measurementGroup.children.length > 0) {
      const obj = this.measurementGroup.children[0];
      this.measurementGroup.remove(obj);
    }
    if (this.callbacks.onMeasureResult) {
      this.callbacks.onMeasureResult(null);
    }
    this.needsRender = true;
  }

  public addMeasurePoint(pt: THREE.Vector3) {
    if (this.measurePoints.length >= 2) {
      this.clearMeasurement();
    }

    if (this.measurePreviewLine) {
      this.measurementGroup.remove(this.measurePreviewLine);
      this.measurePreviewLine = null;
    }

    this.measurePoints.push(pt.clone());

    // Scale marker proportionally to camera distance
    const camDist = this.activeCamera.position.distanceTo(pt);
    const markerRadius = Math.max(camDist * 0.006, 0.4);
    const markerGeom = new THREE.SphereGeometry(markerRadius, 16, 16);
    const markerMat = new THREE.MeshBasicMaterial({ color: 0xffd700, depthTest: false });
    const marker = new THREE.Mesh(markerGeom, markerMat);
    marker.position.copy(pt);
    this.measurementGroup.add(marker);
    this.needsRender = true;

    if (this.measurePoints.length === 2) {
      const p1 = this.measurePoints[0];
      const p2 = this.measurePoints[1];

      // Draw dimension line
      const lineGeom = new THREE.BufferGeometry().setFromPoints([p1, p2]);
      const lineMat = new THREE.LineDashedMaterial({
        color: 0xffd700,
        dashSize: 3,
        gapSize: 1.5,
        depthTest: false
      });
      const dimLine = new THREE.Line(lineGeom, lineMat);
      dimLine.computeLineDistances();
      this.measurementGroup.add(dimLine);

      const distance = p1.distanceTo(p2);
      const dx = Math.abs(p2.x - p1.x);
      const dy = Math.abs(p2.y - p1.y);
      const dz = Math.abs(p2.z - p1.z);

      if (this.callbacks.onMeasureResult) {
        this.callbacks.onMeasureResult({
          p1: [p1.x, p1.y, p1.z],
          p2: [p2.x, p2.y, p2.z],
          distance,
          dx,
          dy,
          dz
        });
      }
    }
  };

  private handleContextMenu = (e: MouseEvent, raycaster: THREE.Raycaster) => {
    const intersects = raycaster.intersectObjects(this.modelGroup.children, true);
    let selected: SelectedCadObject | null = null;
    if (intersects.length > 0) {
      const hit = intersects[0];
      let entity: CadEntity | undefined;
      if (hit.object.userData?.isBatchedLines && hit.index !== undefined) {
        entity = this.findEntityInBatch(hit.object.userData.entityRanges, Math.floor(hit.index / 2));
      } else if ((hit.object.userData?.isBatchedFaces || hit.object.userData?.isBatchedText) && hit.faceIndex !== undefined && hit.faceIndex !== null) {
        entity = this.findEntityInBatch(hit.object.userData.entityRanges, hit.faceIndex);
      } else {
        let topObj: THREE.Object3D | null = hit.object;
        while (topObj && !topObj.userData?.cadEntity && topObj.parent !== this.modelGroup && topObj.parent) {
          topObj = topObj.parent;
        }
        entity = (topObj || hit.object).userData?.cadEntity as CadEntity | undefined;
      }
      if (entity) {
        selected = {
          id: entity.id,
          type: entity.type,
          layer: entity.layer,
          color: entity.color,
          position: [hit.point.x, hit.point.y, hit.point.z],
          details: { ...entity }
        };
      }
    }
    this.callbacks.onContextMenuOpen(e.clientX, e.clientY, selected);
  };

  public selectObject(obj: THREE.Object3D, hitPoint?: THREE.Vector3) {
    this.clearSelection();
    this.selectedMesh = obj;

    // Apply highlight
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        this.originalMaterials.set(mesh, mesh.material);
        mesh.material = this.highlightMaterial;
      } else if ((child as THREE.Line).isLine) {
        const line = child as THREE.Line;
        this.originalMaterials.set(line, line.material);
        line.computeLineDistances();
        line.material = this.highlightLineMaterial;
      }
    });

    const entity = obj.userData?.cadEntity as CadEntity | undefined;
    const pos = hitPoint || obj.position;

    const selectedInfo: SelectedCadObject = {
      id: entity?.id || `obj_${obj.id}`,
      type: entity?.type || obj.type,
      layer: entity?.layer || '0',
      color: entity?.color || '#ffffff',
      position: [pos.x, pos.y, pos.z],
      dimensions: {
        radius: entity?.radius,
        verticesCount: entity?.points?.length || entity?.vertices?.length
      },
      details: entity ? { ...entity } : { name: obj.name, type: obj.type }
    };

    this.callbacks.onObjectSelected(selectedInfo);
  }

  public clearSelection() {
    this.selectedEntities.clear();
    while (this.highlightGroup.children.length > 0) {
      const child = this.highlightGroup.children[0] as THREE.LineSegments;
      child.geometry?.dispose();
      this.highlightGroup.remove(child);
    }
    if (this.highlightOverlay) {
      this.scene.remove(this.highlightOverlay);
      const line = this.highlightOverlay as THREE.Line;
      line.geometry?.dispose();
      this.highlightOverlay = null;
      this.needsRender = true;
    }
    if (this.selectedMesh) {
      this.selectedMesh.traverse((child) => {
        if (this.originalMaterials.has(child)) {
          const mat = this.originalMaterials.get(child)!;
          if ((child as THREE.Mesh).isMesh) {
            (child as THREE.Mesh).material = mat;
          } else if ((child as THREE.Line).isLine) {
            (child as THREE.Line).material = mat as THREE.Material;
          }
        }
      });
      this.originalMaterials.clear();
      this.selectedMesh = null;
      this.needsRender = true;
    }
    this.needsRender = true;
    this.callbacks.onSelectionCountChange?.(0);
    this.callbacks.onObjectSelected(null);
  }

  public loadCadModel(data: CadModelData) {
    if (!data) return;
    this.currentModelData = data;
    this.clearModel();

    // 1. Setup Layer Groups
    Object.keys(data.layers || {}).forEach((layerName) => {
      const grp = new THREE.Group();
      grp.name = `layer_${layerName}`;
      this.layerGroups.set(layerName, grp);
      this.modelGroup.add(grp);
    });

    const entities = data.entities || {};

    // Per-layer batching for massive draw-call reduction (tens of thousands -> 1 per layer)
    const colorCache = new Map<string, [number, number, number]>();
    const tmpColor = new THREE.Color();
    const getRGB = (c?: string): [number, number, number] => {
      const key = c || '#ffffff';
      let rgb = colorCache.get(key);
      if (!rgb) {
        tmpColor.set(key);
        rgb = [tmpColor.r, tmpColor.g, tmpColor.b];
        colorCache.set(key, rgb);
      }
      return rgb;
    };

    interface LineBatch {
      pos: number[];
      col: number[];
      ranges: { endSeg: number; entity: CadEntity }[];
      segCount: number;
    }
    const lineBatches = new Map<string, LineBatch>();
    const getLineBatch = (layerName: string): LineBatch => {
      const key = layerName || '0';
      let b = lineBatches.get(key);
      if (!b) {
        b = { pos: [], col: [], ranges: [], segCount: 0 };
        lineBatches.set(key, b);
      }
      return b;
    };
    const pushSeg = (
      b: LineBatch,
      x1: number, y1: number, z1: number,
      x2: number, y2: number, z2: number,
      r: number, g: number, bl: number
    ) => {
      b.pos.push(x1, y1, z1, x2, y2, z2);
      b.col.push(r, g, bl, r, g, bl);
      b.segCount++;
    };

    // 2. Batch Lines
    if (entities.lines) {
      for (const l of entities.lines) {
        if (!l.start || !l.end) continue;
        const b = getLineBatch(l.layer);
        const [r, g, bl] = getRGB(l.color);
        pushSeg(b, l.start[0], l.start[1], l.start[2], l.end[0], l.end[1], l.end[2], r, g, bl);
        b.ranges.push({ endSeg: b.segCount, entity: l });
      }
    }

    // 3. Batch Circles (32-segment tessellation directly into typed array)
    if (entities.circles) {
      const segs = 32;
      const step = (Math.PI * 2) / segs;
      for (const c of entities.circles) {
        if (!c.center || c.radius === undefined) continue;
        const b = getLineBatch(c.layer);
        const [r, g, bl] = getRGB(c.color);
        const cx = c.center[0], cy = c.center[1], cz = c.center[2] || 0;
        const rad = c.radius;
        let px = cx + rad, py = cy;
        for (let i = 1; i <= segs; i++) {
          const th = i * step;
          const nx = cx + rad * Math.cos(th);
          const ny = cy + rad * Math.sin(th);
          pushSeg(b, px, py, cz, nx, ny, cz, r, g, bl);
          px = nx;
          py = ny;
        }
        b.ranges.push({ endSeg: b.segCount, entity: c });
      }
    }

    // 4. Batch Arcs (adaptive 8..32 segments)
    if (entities.arcs) {
      for (const a of entities.arcs) {
        if (!a.center || a.radius === undefined) continue;
        const startRad = (a.start_angle ?? 0) * (Math.PI / 180);
        const endRad = (a.end_angle ?? 360) * (Math.PI / 180);
        let sweep = endRad - startRad;
        if (sweep < 0) sweep = ((sweep % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        const segs = Math.max(8, Math.min(32, Math.ceil(sweep / (Math.PI / 16))));
        const b = getLineBatch(a.layer);
        const [r, g, bl] = getRGB(a.color);
        const cx = a.center[0], cy = a.center[1], cz = a.center[2] || 0;
        const rad = a.radius;
        let px = cx + rad * Math.cos(startRad);
        let py = cy + rad * Math.sin(startRad);
        for (let i = 1; i <= segs; i++) {
          const th = startRad + (i / segs) * sweep;
          const nx = cx + rad * Math.cos(th);
          const ny = cy + rad * Math.sin(th);
          pushSeg(b, px, py, cz, nx, ny, cz, r, g, bl);
          px = nx;
          py = ny;
        }
        b.ranges.push({ endSeg: b.segCount, entity: a });
      }
    }

    // 5. Batch Polylines (also enforce closing edge when is_closed is true)
    if (entities.polylines) {
      for (const p of entities.polylines) {
        if (!p.points || p.points.length < 2) continue;
        const b = getLineBatch(p.layer);
        const [r, g, bl] = getRGB(p.color);
        for (let i = 0; i < p.points.length - 1; i++) {
          const p1 = p.points[i];
          const p2 = p.points[i + 1];
          pushSeg(b, p1[0], p1[1], p1[2] || 0, p2[0], p2[1], p2[2] || 0, r, g, bl);
        }
        if (p.is_closed && p.points.length >= 3) {
          const first = p.points[0];
          const last = p.points[p.points.length - 1];
          if (
            Math.abs(first[0] - last[0]) > 1e-6 ||
            Math.abs(first[1] - last[1]) > 1e-6 ||
            Math.abs((first[2] || 0) - (last[2] || 0)) > 1e-6
          ) {
            pushSeg(b, last[0], last[1], last[2] || 0, first[0], first[1], first[2] || 0, r, g, bl);
          }
        }
        b.ranges.push({ endSeg: b.segCount, entity: p });
      }
    }

    // Finalize 1 LineSegments draw call per layer
    const clipPlanes = this.clippingEnabled ? [this.clippingPlane] : [];
    lineBatches.forEach((b, layerName) => {
      if (b.segCount === 0) return;
      const geom = new THREE.BufferGeometry();
      const posArr = new Float32Array(b.pos);
      const colArr = new Float32Array(b.col);
      geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      geom.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
      geom.userData.origColors = new Float32Array(colArr);
      const mat = new THREE.LineBasicMaterial({
        vertexColors: true,
        clippingPlanes: clipPlanes
      });
      const segsObj = new THREE.LineSegments(geom, mat);
      segsObj.userData.isBatchedLines = true;
      segsObj.userData.entityRanges = b.ranges;
      this.addToLayer(layerName, segsObj);
    });

    // 6. Batch 3DFaces per layer
    if (entities.faces_3d && entities.faces_3d.length > 0) {
      const faceBatches = new Map<string, { pos: number[]; col: number[]; ranges: { endSeg: number; entity: CadEntity }[]; triCount: number }>();
      for (const f of entities.faces_3d) {
        if (!f.vertices || f.vertices.length < 3) continue;
        const layerKey = f.layer || '0';
        let fb = faceBatches.get(layerKey);
        if (!fb) {
          fb = { pos: [], col: [], ranges: [], triCount: 0 };
          faceBatches.set(layerKey, fb);
        }
        const [r, g, bl] = getRGB(f.color || '#dddddd');
        const v0 = f.vertices[0], v1 = f.vertices[1], v2 = f.vertices[2], v3 = f.vertices[3] || v2;
        fb.pos.push(
          v0[0], v0[1], v0[2], v1[0], v1[1], v1[2], v2[0], v2[1], v2[2],
          v0[0], v0[1], v0[2], v2[0], v2[1], v2[2], v3[0], v3[1], v3[2]
        );
        for (let k = 0; k < 6; k++) fb.col.push(r, g, bl);
        fb.triCount += 2;
        fb.ranges.push({ endSeg: fb.triCount, entity: f });
      }
      faceBatches.forEach((fb, layerName) => {
        if (fb.triCount === 0) return;
        const geom = new THREE.BufferGeometry();
        const colArr = new Float32Array(fb.col);
        geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fb.pos), 3));
        geom.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
        geom.computeVertexNormals();
        geom.userData.origColors = new Float32Array(colArr);
        const mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          side: THREE.DoubleSide,
          clippingPlanes: clipPlanes
        });
        const mesh = new THREE.Mesh(geom, mat);
        mesh.userData.isBatchedFaces = true;
        mesh.userData.entityRanges = fb.ranges;
        this.addToLayer(layerName, mesh);
      });
    }

    // 7. Render Text & MText via Shared 2048x2048 Texture Atlases (3000+ draw calls -> ~6 draw calls)
    if (entities.texts && entities.texts.length > 0) {
      this.buildBatchedTextAtlases(entities.texts, getRGB, clipPlanes);
    }

    // 7.5 Render Solid Hatches batched per layer
    if (entities.hatches && entities.hatches.length > 0) {
      this.buildBatchedHatches(entities.hatches, getRGB, clipPlanes);
    }

    // 7.6 Render Embedded OLE2FRAME Images (Logos, Pasted Bitmaps)
    if (entities.ole_images && entities.ole_images.length > 0) {
      const texLoader = new THREE.TextureLoader();
      entities.ole_images.forEach((img) => {
        if (!img.data_url || !img.min || !img.max) return;
        const w = img.max[0] - img.min[0];
        const h = img.max[1] - img.min[1];
        if (w <= 0 || h <= 0) return;

        const tex = texLoader.load(img.data_url);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;

        const geom = new THREE.PlaneGeometry(w, h);
        const mat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          side: THREE.DoubleSide,
          depthWrite: false,
          clippingPlanes: this.clippingEnabled ? [this.clippingPlane] : []
        });
        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.set(
          (img.min[0] + img.max[0]) / 2,
          (img.min[1] + img.max[1]) / 2,
          (img.min[2] || 0) + 0.005
        );
        mesh.userData.cadEntity = img;
        this.addToLayer(img.layer, mesh);
      });
    }

    // 8. Render SolidWorks Tessellated Mesh
    if (data.solidworksData?.mesh_data?.positions) {
      const pos = data.solidworksData.mesh_data.positions;
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geom.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({
        color: 0x8fa8c0, // Classic SolidWorks metallic steel blue
        roughness: 0.35,
        metalness: 0.25,
        side: THREE.DoubleSide,
        clippingPlanes: this.clippingEnabled ? [this.clippingPlane] : []
      });
      const swMesh = new THREE.Mesh(geom, mat);
      swMesh.userData.cadEntity = {
        id: 'solidworks_body',
        type: 'SOLID_MESH',
        layer: 'SolidWorks_Part',
        color: '#8fa8c0',
        userData: data.solidworksData.metadata
      };
      this.modelGroup.add(swMesh);
    }

    // 9. Render 3D CAD & Mesh (STEP / IGES via OpenCASCADE WASM, GLB / GLTF / STL direct)
    if (data.mesh3dData) {
      const m3d = data.mesh3dData;

      if (m3d.mesh_format === 'occt' && m3d.occtMeshes && m3d.occtMeshes.length > 0) {
        m3d.occtMeshes.forEach((om, idx) => {
          const geom = new THREE.BufferGeometry();
          const posArr = om.positions instanceof Float32Array ? om.positions : new Float32Array(om.positions);
          geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
          if (om.normals && om.normals.length === posArr.length) {
            const normArr = om.normals instanceof Float32Array ? om.normals : new Float32Array(om.normals);
            geom.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
          } else {
            geom.computeVertexNormals();
          }
          if (om.indices && om.indices.length > 0) {
            const idxArr = om.indices instanceof Uint32Array ? om.indices : new Uint32Array(om.indices);
            geom.setIndex(new THREE.BufferAttribute(idxArr, 1));
          }

          const baseColor = om.color && om.color.length >= 3
            ? new THREE.Color(om.color[0], om.color[1], om.color[2])
            : new THREE.Color(0x94b8d8);
          const hexColor = `#${baseColor.getHexString()}`;

          const clip = this.clippingEnabled ? [this.clippingPlane] : [];
          let material: THREE.Material | THREE.Material[];
          const coloredFaces = (om.brep_faces || []).filter((bf) => bf.color && bf.color.length >= 3);

          if (coloredFaces.length > 0 && om.indices && om.indices.length > 0) {
            const defaultMat = new THREE.MeshStandardMaterial({
              color: baseColor,
              roughness: 0.35,
              metalness: 0.25,
              side: THREE.DoubleSide,
              clippingPlanes: clip
            });
            const mats: THREE.MeshStandardMaterial[] = [defaultMat];
            const colorToMatIdx = new Map<string, number>();
            const triCount = Math.floor(om.indices.length / 3);
            const triMat = new Int32Array(triCount);

            for (const bf of coloredFaces) {
              const c = bf.color!;
              const key = `${c[0].toFixed(3)},${c[1].toFixed(3)},${c[2].toFixed(3)}`;
              let mi = colorToMatIdx.get(key);
              if (mi === undefined) {
                mi = mats.length;
                colorToMatIdx.set(key, mi);
                mats.push(
                  new THREE.MeshStandardMaterial({
                    color: new THREE.Color(c[0], c[1], c[2]),
                    roughness: 0.35,
                    metalness: 0.25,
                    side: THREE.DoubleSide,
                    clippingPlanes: clip
                  })
                );
              }
              const startT = Math.max(0, bf.first);
              const endT = Math.min(triCount - 1, bf.last);
              for (let t = startT; t <= endT; t++) triMat[t] = mi;
            }

            // Group contiguous triangles sharing the same material index
            let runStart = 0;
            for (let t = 1; t <= triCount; t++) {
              if (t === triCount || triMat[t] !== triMat[runStart]) {
                geom.addGroup(runStart * 3, (t - runStart) * 3, triMat[runStart]);
                runStart = t;
              }
            }
            material = mats;
          } else {
            material = new THREE.MeshStandardMaterial({
              color: baseColor,
              roughness: 0.35,
              metalness: 0.25,
              side: THREE.DoubleSide,
              clippingPlanes: clip
            });
          }

          const partName = om.name || `Part_${idx + 1}`;
          const mesh = new THREE.Mesh(geom, material);
          mesh.name = partName;
          mesh.userData.cadEntity = {
            id: partName,
            type: 'SOLID_MESH',
            layer: partName,
            color: hexColor,
            userData: { partName, vertices: Math.floor(posArr.length / 3) }
          };
          this.addToLayer(partName, mesh);
        });
      } else {
        let buffer: ArrayBuffer | null = m3d.buffer || null;
        if (!buffer && m3d.data_b64) {
          const binStr = atob(m3d.data_b64);
          const bytes = new Uint8Array(binStr.length);
          for (let i = 0; i < binStr.length; i++) {
            bytes[i] = binStr.charCodeAt(i);
          }
          buffer = bytes.buffer;
        }

        if (buffer) {
          if (m3d.mesh_format === 'stl') {
            const stlLoader = new STLLoader();
            const geom = stlLoader.parse(buffer);
            geom.computeVertexNormals();
            const mat = new THREE.MeshStandardMaterial({
              color: 0x94b8d8,
              roughness: 0.35,
              metalness: 0.25,
              side: THREE.DoubleSide,
              clippingPlanes: this.clippingEnabled ? [this.clippingPlane] : []
            });
            const stlMesh = new THREE.Mesh(geom, mat);
            stlMesh.userData.cadEntity = {
              id: 'stl_mesh',
              type: 'SOLID_MESH',
              layer: data.filename,
              color: '#94b8d8',
              userData: data.statistics
            };
            this.addToLayer(data.filename, stlMesh);
          } else {
            const gltfLoader = new GLTFLoader();
            gltfLoader.parse(
              buffer,
              '',
              (gltf) => {
                let partIdx = 0;
                gltf.scene.traverse((child) => {
                  if ((child as THREE.Mesh).isMesh) {
                    const m = child as THREE.Mesh;
                    partIdx++;
                    const layerKey = m.name || data.filename;
                    if (m.material) {
                      const mats = Array.isArray(m.material) ? m.material : [m.material];
                      mats.forEach((mt) => {
                        mt.side = THREE.DoubleSide;
                        mt.clippingPlanes = this.clippingEnabled ? [this.clippingPlane] : [];
                      });
                    }
                    m.userData.cadEntity = {
                      id: m.name || `part_${partIdx}`,
                      type: 'SOLID_MESH',
                      layer: layerKey,
                      color: '#38bdf8',
                      userData: { partName: m.name || `Part ${partIdx}` }
                    };
                  }
                });
                this.modelGroup.add(gltf.scene);
                this.snapPoints = [];
                this.snapPointsDirty = true;
                const loadedBox = new THREE.Box3().setFromObject(this.modelGroup);
                this.cachedModelBox = loadedBox.clone();
                this.updateGrid(loadedBox);
                // Hide grid by default for 3D models
                this.helpersGroup.visible = false;
                this.initialView = 'iso';
                this.fitToModel('iso');
                this.needsRender = true;
              },
              (err) => {
                console.error('GLTFLoader parse error:', err);
              }
            );
            return; // Async GLTF callback handles grid & fitToModel
          }
        }
      }
    }

    // Build snap points lazily only when measurement mode is turned on
    this.snapPoints = [];
    this.snapPointsDirty = true;
    if (this.isMeasureMode) {
      this.buildSnapPoints(data);
      this.snapPointsDirty = false;
    }

    // Use backend-computed bounds in O(1) when available, avoiding expensive CPU traversal of all vertices
    let box: THREE.Box3;
    if (
      data.bounds?.min &&
      data.bounds?.max &&
      data.bounds.min.length === 3 &&
      data.bounds.max.length === 3 &&
      Number.isFinite(data.bounds.min[0]) &&
      Number.isFinite(data.bounds.max[0]) &&
      (data.bounds.max[0] > data.bounds.min[0] || data.bounds.max[1] > data.bounds.min[1])
    ) {
      box = new THREE.Box3(
        new THREE.Vector3(data.bounds.min[0], data.bounds.min[1], data.bounds.min[2]),
        new THREE.Vector3(data.bounds.max[0], data.bounds.max[1], data.bounds.max[2])
      );
    } else {
      box = new THREE.Box3().setFromObject(this.modelGroup);
    }
    this.cachedModelBox = box.clone();
    this.updateGrid(box);

    // Default to Front view for 2D DWG / AutoCAD drawings; ISO for 3D models
    const size = box.getSize(new THREE.Vector3());
    const is2D = size.z < 1e-2 || size.z / Math.max(size.x, size.y, 1) < 0.01;
    const is3DModel = data.category === 'mesh_3d' || data.category === 'solidworks' || !is2D;
    this.helpersGroup.visible = false;
    this.initialView = !is3DModel && (data.format === 'dwg' || data.category === 'autocad') ? 'front' : 'iso';
    this.fitToModel(this.initialView);
    if (this.currentTheme === 'light' || this.currentTheme === 'christmas-light' || this.currentTheme === 'cny-light' || this.currentTheme === 'mothersday-light' || this.currentTheme === 'fathersday-light' || this.currentTheme === 'national-light') {
      this.setTheme(this.currentTheme);
    }
    this.needsRender = true;
  }

  private buildSnapPoints(data: CadModelData) {
    this.snapPoints = [];
    const maxPts = 25000;
    const entities = data.entities || {};

    if (entities.lines) {
      for (const l of entities.lines) {
        if (!l.start || !l.end) continue;
        const p1 = new THREE.Vector3(...l.start);
        const p2 = new THREE.Vector3(...l.end);
        this.snapPoints.push({ pos: p1, type: 'endpoint' });
        this.snapPoints.push({ pos: p2, type: 'endpoint' });
        this.snapPoints.push({ pos: p1.clone().add(p2).multiplyScalar(0.5), type: 'midpoint' });
        if (this.snapPoints.length >= maxPts) return;
      }
    }

    if (entities.polylines) {
      for (const pl of entities.polylines) {
        if (!pl.points) continue;
        for (const pt of pl.points) {
          this.snapPoints.push({ pos: new THREE.Vector3(...pt), type: 'endpoint' });
          if (this.snapPoints.length >= maxPts) return;
        }
      }
    }

    if (entities.circles) {
      for (const c of entities.circles) {
        if (!c.center || c.radius === undefined) continue;
        const cx = c.center[0], cy = c.center[1], cz = c.center[2], r = c.radius;
        this.snapPoints.push({ pos: new THREE.Vector3(cx, cy, cz), type: 'center' });
        this.snapPoints.push({ pos: new THREE.Vector3(cx + r, cy, cz), type: 'vertex' });
        this.snapPoints.push({ pos: new THREE.Vector3(cx - r, cy, cz), type: 'vertex' });
        this.snapPoints.push({ pos: new THREE.Vector3(cx, cy + r, cz), type: 'vertex' });
        this.snapPoints.push({ pos: new THREE.Vector3(cx, cy - r, cz), type: 'vertex' });
        if (this.snapPoints.length >= maxPts) return;
      }
    }

    if (entities.arcs) {
      for (const a of entities.arcs) {
        if (!a.center) continue;
        this.snapPoints.push({ pos: new THREE.Vector3(...a.center), type: 'center' });
        if (this.snapPoints.length >= maxPts) return;
      }
    }

    // Also sample 3D mesh vertices for STEP / GLB / STL snapping
    this.modelGroup.traverse((obj) => {
      if (this.snapPoints.length >= maxPts) return;
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry && obj.userData?.cadEntity?.type === 'SOLID_MESH') {
        const posAttr = mesh.geometry.getAttribute('position');
        if (!posAttr) return;
        const step = Math.max(1, Math.floor(posAttr.count / 3000));
        mesh.updateMatrixWorld();
        for (let i = 0; i < posAttr.count; i += step) {
          const v = new THREE.Vector3().fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
          this.snapPoints.push({ pos: v, type: 'vertex' });
          if (this.snapPoints.length >= maxPts) break;
        }
      }
    });
  }

  public resetToInitialView(): 'front' | 'iso' {
    this.fitToModel(this.initialView);
    return this.initialView;
  }

  private buildBatchedTextAtlases(
    texts: CadEntity[],
    getRGB: (c?: string) => [number, number, number],
    clipPlanes: THREE.Plane[]
  ) {
    const ATLAS_SIZE = 2048;
    const FONT_SIZE = 48;
    const LINE_HEIGHT = FONT_SIZE * 1.25;
    const PAD = 6;
    const CAP_RATIO = 0.85;
    const FONT_STR = `600 ${FONT_SIZE}px "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", Arial, sans-serif`;

    interface AtlasPage {
      canvas: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D;
      cursorX: number;
      cursorY: number;
      shelfH: number;
      texture?: THREE.CanvasTexture;
    }

    const pages: AtlasPage[] = [];
    const newPage = (): AtlasPage => {
      const canvas = document.createElement('canvas');
      canvas.width = ATLAS_SIZE;
      canvas.height = ATLAS_SIZE;
      const ctx = canvas.getContext('2d')!;
      ctx.font = FONT_STR;
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'top';
      const p: AtlasPage = { canvas, ctx, cursorX: 2, cursorY: 2, shelfH: 0 };
      pages.push(p);
      return p;
    };

    interface GlyphSlot {
      pageIdx: number;
      u0: number;
      vBot: number;
      u1: number;
      vTop: number;
      pxW: number;
      pxH: number;
    }

    // Deduplicate repeated labels (e.g. identical dimension numbers) across the entire drawing!
    const glyphCache = new Map<string, GlyphSlot>();
    let curPage = newPage();

    interface TextBatch {
      pageIdx: number;
      layerName: string;
      pos: number[];
      uv: number[];
      col: number[];
      ranges: { endSeg: number; entity: CadEntity }[];
      triCount: number;
    }
    const batches = new Map<string, TextBatch>();

    for (const t of texts) {
      const raw = (t.text || '').trim();
      if (!raw || !t.insert) continue;

      const singleLineH = Math.max(t.height || 2.5, 0.2);
      const worldPerPx = singleLineH / (FONT_SIZE * CAP_RATIO);
      const widthFactor = t.width_factor && t.width_factor > 0 ? t.width_factor : 1.0;
      const align = t.align ?? (t.type === 'MTEXT' ? 1 : 7);
      const colAlign = (align - 1) % 3;
      const rowAlign = Math.floor((align - 1) / 3);
      const maxPxWidth = t.box_width && t.box_width > 0 ? t.box_width / (worldPerPx * widthFactor) : 0;
      const wrapKey = maxPxWidth > 0 ? Math.round(maxPxWidth / 16) : 0;
      const cacheKey = `${raw}|${colAlign}|${wrapKey}`;

      let slot = glyphCache.get(cacheKey);
      if (!slot) {
        const ctx = curPage.ctx;
        ctx.font = FONT_STR;

        const rawLines = raw.split('\n');
        const lines: string[] = [];
        for (const rl of rawLines) {
          if (maxPxWidth > 0 && ctx.measureText(rl).width > maxPxWidth) {
            let current = '';
            for (const ch of rl) {
              const test = current + ch;
              if (current && ctx.measureText(test).width > maxPxWidth) {
                lines.push(current);
                current = ch;
              } else {
                current = test;
              }
            }
            if (current) lines.push(current);
          } else {
            lines.push(rl);
          }
        }

        let maxLineW = 0;
        const lineWidths: number[] = [];
        for (const l of lines) {
          const w = ctx.measureText(l).width;
          lineWidths.push(w);
          if (w > maxLineW) maxLineW = w;
        }

        let drawW = Math.max(Math.ceil(maxLineW + PAD * 2), 4);
        let drawH = Math.max(Math.ceil(LINE_HEIGHT * lines.length + PAD * 2), 4);
        let scaleDown = 1.0;
        if (drawW > ATLAS_SIZE - 8 || drawH > ATLAS_SIZE - 8) {
          scaleDown = Math.min((ATLAS_SIZE - 8) / drawW, (ATLAS_SIZE - 8) / drawH);
          drawW = Math.max(4, Math.floor(drawW * scaleDown));
          drawH = Math.max(4, Math.floor(drawH * scaleDown));
        }

        // Shelf-pack into atlas page
        if (curPage.cursorX + drawW + 2 > ATLAS_SIZE) {
          curPage.cursorX = 2;
          curPage.cursorY += curPage.shelfH + 2;
          curPage.shelfH = 0;
        }
        if (curPage.cursorY + drawH + 2 > ATLAS_SIZE) {
          curPage = newPage();
        }

        const ox = curPage.cursorX;
        const oy = curPage.cursorY;
        const pCtx = curPage.ctx;
        pCtx.save();
        pCtx.translate(ox, oy);
        if (scaleDown < 1.0) {
          pCtx.scale(scaleDown, scaleDown);
        }
        pCtx.font = FONT_STR;
        pCtx.fillStyle = '#ffffff';
        pCtx.textBaseline = 'top';
        for (let li = 0; li < lines.length; li++) {
          let dx = PAD;
          if (colAlign === 1) dx = PAD + (maxLineW - lineWidths[li]) / 2;
          else if (colAlign === 2) dx = PAD + (maxLineW - lineWidths[li]);
          pCtx.fillText(lines[li], dx, PAD + li * LINE_HEIGHT);
        }
        pCtx.restore();

        curPage.cursorX += drawW + 2;
        if (drawH > curPage.shelfH) curPage.shelfH = drawH;

        slot = {
          pageIdx: pages.length - 1,
          u0: ox / ATLAS_SIZE,
          u1: (ox + drawW) / ATLAS_SIZE,
          vTop: 1 - oy / ATLAS_SIZE,
          vBot: 1 - (oy + drawH) / ATLAS_SIZE,
          pxW: drawW / scaleDown,
          pxH: drawH / scaleDown
        };
        glyphCache.set(cacheKey, slot);
      }

      const worldW = slot.pxW * worldPerPx * widthFactor;
      const worldH = slot.pxH * worldPerPx;
      const padWorldX = PAD * worldPerPx * widthFactor;
      const padWorldY = PAD * worldPerPx;

      let offsetX = 0;
      if (colAlign === 0) offsetX = worldW / 2 - padWorldX;
      else if (colAlign === 2) offsetX = -(worldW / 2 - padWorldX);

      let offsetY = 0;
      if (rowAlign === 0) offsetY = -(worldH / 2 - padWorldY);
      else if (rowAlign === 2) offsetY = worldH / 2 - padWorldY;

      const lx0 = offsetX - worldW / 2;
      const lx1 = offsetX + worldW / 2;
      const ly0 = offsetY - worldH / 2;
      const ly1 = offsetY + worldH / 2;

      const rad = ((t.rotation || 0) * Math.PI) / 180;
      const cosR = Math.cos(rad);
      const sinR = Math.sin(rad);
      const ix = t.insert[0];
      const iy = t.insert[1];
      const iz = (t.insert[2] || 0) + 0.05;

      const blX = ix + lx0 * cosR - ly0 * sinR;
      const blY = iy + lx0 * sinR + ly0 * cosR;
      const brX = ix + lx1 * cosR - ly0 * sinR;
      const brY = iy + lx1 * sinR + ly0 * cosR;
      const trX = ix + lx1 * cosR - ly1 * sinR;
      const trY = iy + lx1 * sinR + ly1 * cosR;
      const tlX = ix + lx0 * cosR - ly1 * sinR;
      const tlY = iy + lx0 * sinR + ly1 * cosR;

      const layerKey = t.layer || '0';
      const bKey = `${layerKey}\0${slot.pageIdx}`;
      let tb = batches.get(bKey);
      if (!tb) {
        tb = { pageIdx: slot.pageIdx, layerName: layerKey, pos: [], uv: [], col: [], ranges: [], triCount: 0 };
        batches.set(bKey, tb);
      }

      const [r, g, b] = getRGB(t.color && t.color !== '#000000' ? t.color : '#ffffff');
      // Two triangles: (BL, BR, TR) and (BL, TR, TL)
      tb.pos.push(
        blX, blY, iz, brX, brY, iz, trX, trY, iz,
        blX, blY, iz, trX, trY, iz, tlX, tlY, iz
      );
      tb.uv.push(
        slot.u0, slot.vBot, slot.u1, slot.vBot, slot.u1, slot.vTop,
        slot.u0, slot.vBot, slot.u1, slot.vTop, slot.u0, slot.vTop
      );
      for (let k = 0; k < 6; k++) tb.col.push(r, g, b);
      tb.triCount += 2;
      tb.ranges.push({ endSeg: tb.triCount, entity: t });
    }

    const maxAniso = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    for (const p of pages) {
      const tex = new THREE.CanvasTexture(p.canvas);
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = maxAniso;
      p.texture = tex;
    }

    batches.forEach((tb) => {
      if (tb.triCount === 0) return;
      const geom = new THREE.BufferGeometry();
      const colArr = new Float32Array(tb.col);
      geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tb.pos), 3));
      geom.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(tb.uv), 2));
      geom.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
      geom.userData.origColors = new Float32Array(colArr);
      const mat = new THREE.MeshBasicMaterial({
        map: pages[tb.pageIdx].texture,
        vertexColors: true,
        transparent: true,
        alphaTest: 0.02,
        side: THREE.DoubleSide,
        depthWrite: false,
        clippingPlanes: clipPlanes
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.userData.isBatchedText = true;
      mesh.userData.entityRanges = tb.ranges;
      this.addToLayer(tb.layerName, mesh);
    });
  }

  private isPointInPoly2D(px: number, py: number, poly: [number, number, number][]): boolean {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1];
      const xj = poly[j][0], yj = poly[j][1];
      const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  private buildBatchedHatches(
    hatches: CadEntity[],
    getRGB: (c?: string) => [number, number, number],
    clipPlanes: THREE.Plane[]
  ) {
    const batches = new Map<string, { pos: number[]; col: number[]; ranges: { endSeg: number; entity: CadEntity }[]; triCount: number }>();

    for (const h of hatches) {
      const paths = (h.paths || []).filter((p) => p && p.length >= 3);
      if (paths.length === 0) continue;

      const zVal = (paths[0][0][2] || 0) + 0.01;
      const withArea = paths.map((pts) => {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of pts) {
          if (p[0] < minX) minX = p[0];
          if (p[1] < minY) minY = p[1];
          if (p[0] > maxX) maxX = p[0];
          if (p[1] > maxY) maxY = p[1];
        }
        return { pts, area: (maxX - minX) * (maxY - minY) };
      }).sort((a, b) => b.area - a.area);

      const outers: { shape: THREE.Shape; pts: [number, number, number][] }[] = [];
      for (const item of withArea) {
        const testPt = item.pts[0];
        let parentOuter: { shape: THREE.Shape; pts: [number, number, number][] } | null = null;
        let containCount = 0;
        for (const outer of outers) {
          if (this.isPointInPoly2D(testPt[0], testPt[1], outer.pts)) {
            containCount++;
            parentOuter = outer;
          }
        }
        if (containCount % 2 === 1 && parentOuter) {
          const hole = new THREE.Path();
          hole.moveTo(item.pts[0][0], item.pts[0][1]);
          for (let i = 1; i < item.pts.length; i++) hole.lineTo(item.pts[i][0], item.pts[i][1]);
          hole.closePath();
          parentOuter.shape.holes.push(hole);
        } else {
          const shape = new THREE.Shape();
          shape.moveTo(item.pts[0][0], item.pts[0][1]);
          for (let i = 1; i < item.pts.length; i++) shape.lineTo(item.pts[i][0], item.pts[i][1]);
          shape.closePath();
          outers.push({ shape, pts: item.pts });
        }
      }
      if (outers.length === 0) continue;

      const sGeom = new THREE.ShapeGeometry(outers.map((o) => o.shape));
      const posAttr = sGeom.getAttribute('position');
      const idxAttr = sGeom.getIndex();
      if (posAttr && idxAttr && idxAttr.count >= 3) {
        const layerKey = h.layer || '0';
        let hb = batches.get(layerKey);
        if (!hb) {
          hb = { pos: [], col: [], ranges: [], triCount: 0 };
          batches.set(layerKey, hb);
        }
        const [r, g, b] = getRGB(h.color || '#ffffff');
        for (let k = 0; k < idxAttr.count; k++) {
          const vi = idxAttr.getX(k);
          hb.pos.push(posAttr.getX(vi), posAttr.getY(vi), zVal);
          hb.col.push(r, g, b);
        }
        hb.triCount += Math.floor(idxAttr.count / 3);
        hb.ranges.push({ endSeg: hb.triCount, entity: h });
      }
      sGeom.dispose();
    }

    batches.forEach((hb, layerName) => {
      if (hb.triCount === 0) return;
      const geom = new THREE.BufferGeometry();
      const colArr = new Float32Array(hb.col);
      geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(hb.pos), 3));
      geom.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
      geom.userData.origColors = new Float32Array(colArr);
      const mat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        clippingPlanes: clipPlanes
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.userData.isBatchedFaces = true;
      mesh.userData.entityRanges = hb.ranges;
      this.addToLayer(layerName, mesh);
    });
  }

  public updateGrid(box: THREE.Box3) {
    if (box.isEmpty()) return;

    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    const maxDim = Math.max(size.x, size.y, 100);
    // Grid spans 3-4x the model size with nice rounded divisions
    const primarySize = Math.max(maxDim * 3.5, 2000);
    const globalSize = primarySize * 5;

    // Clear old helpers from helpersGroup
    while (this.helpersGroup.children.length > 0) {
      const child = this.helpersGroup.children[0];
      this.helpersGroup.remove(child);
    }

    const zBase = Math.min(box.min.z, 0) - 0.05;
    const isLight = this.currentTheme === 'light' || this.currentTheme === 'christmas-light' || this.currentTheme === 'cny-light' || this.currentTheme === 'mothersday-light' || this.currentTheme === 'fathersday-light' || this.currentTheme === 'national-light';

    // 1. Expansive Global Background Grid (wide boundary coverage)
    this.globalGridHelper = new THREE.GridHelper(
      globalSize,
      60,
      isLight ? 0xe3d6d6 : 0x362424,
      isLight ? 0xebe0e0 : 0x291b1b
    );
    this.globalGridHelper.rotation.x = Math.PI / 2;
    this.globalGridHelper.position.set(center.x, center.y, zBase - 0.05);
    this.helpersGroup.add(this.globalGridHelper);

    // 2. High-precision Primary CAD Grid
    this.gridHelper = new THREE.GridHelper(
      primarySize,
      120,
      isLight ? 0xd4a5a5 : 0x4d3131,
      isLight ? 0xe5d9d9 : 0x312020
    );
    this.gridHelper.rotation.x = Math.PI / 2;
    this.gridHelper.position.set(center.x, center.y, zBase);
    this.helpersGroup.add(this.gridHelper);

    // 3. Adaptive Coordinate Axes at origin or drawing min corner
    const axisLength = Math.max(maxDim * 0.12, 50);
    this.axesHelper = new THREE.AxesHelper(axisLength);
    if (box.min.x > 800 || box.max.x < -800 || box.min.y > 800 || box.max.y < -800) {
      this.axesHelper.position.set(box.min.x, box.min.y, zBase);
    } else {
      this.axesHelper.position.set(0, 0, zBase);
    }
    this.helpersGroup.add(this.axesHelper);
  }

  public captureViewportImage(
    cropRect?: { left: number; top: number; width: number; height: number } | null,
    forceWhitePaper = false,
    colorMode: 'color' | 'grayscale' | 'bw' = 'color'
  ): string {
    const prevTheme = this.currentTheme;
    const prevHelpers = this.helpersGroup.visible;
    const prevPixelRatio = this.renderer.getPixelRatio();
    const canvas = this.renderer.domElement;
    const domRect = canvas.getBoundingClientRect();
    const viewW = Math.max(1, Math.round(domRect.width || canvas.clientWidth || 1280));
    const viewH = Math.max(1, Math.round(domRect.height || canvas.clientHeight || 720));

    if (forceWhitePaper && prevTheme !== 'light') {
      this.setTheme('light');
    }
    const prevBg = this.scene.background;
    if (forceWhitePaper) {
      this.scene.background = new THREE.Color(0xffffff);
    }

    if (colorMode !== 'color') {
      const isWhiteBg = forceWhitePaper || prevTheme === 'light' || prevTheme === 'christmas-light' || prevTheme === 'cny-light' || prevTheme === 'mothersday-light' || prevTheme === 'fathersday-light' || prevTheme === 'national-light';
      this.modelGroup.traverse((obj) => {
        if (obj.userData?.isBatchedLines || obj.userData?.isBatchedFaces || obj.userData?.isBatchedText) {
          const geom = (obj as THREE.LineSegments | THREE.Mesh).geometry;
          const colAttr = geom?.getAttribute('color') as THREE.BufferAttribute | undefined;
          if (colAttr) {
            const arr = colAttr.array as Float32Array;
            if (!geom.userData.origColors) {
              geom.userData.origColors = new Float32Array(arr);
            }
            for (let i = 0; i < arr.length; i += 3) {
              if (colorMode === 'bw') {
                const v = isWhiteBg ? 0 : 1;
                arr[i] = v;
                arr[i + 1] = v;
                arr[i + 2] = v;
              } else {
                let lum = 0.299 * arr[i] + 0.587 * arr[i + 1] + 0.114 * arr[i + 2];
                if (isWhiteBg && lum > 0.65) {
                  lum = 0.45 + (lum - 0.65) * 0.25;
                }
                arr[i] = lum;
                arr[i + 1] = lum;
                arr[i + 2] = lum;
              }
            }
            colAttr.needsUpdate = true;
          }
          return;
        }

        const mat = (obj as THREE.Mesh | THREE.Line).material as
          | THREE.LineBasicMaterial
          | THREE.MeshBasicMaterial
          | undefined;
        if (!mat || Array.isArray(mat) || !mat.color) return;
        if (obj.userData?.cadEntity?.type === 'OLE_IMAGE') return;
        if (obj.userData._origColorHex === undefined) {
          obj.userData._origColorHex = mat.color.getHex();
        }
        if (colorMode === 'bw') {
          mat.color.setHex(isWhiteBg ? 0x000000 : 0xffffff);
        } else {
          let lum = 0.299 * mat.color.r + 0.587 * mat.color.g + 0.114 * mat.color.b;
          if (isWhiteBg && lum > 0.65) {
            lum = 0.45 + (lum - 0.65) * 0.25;
          }
          mat.color.setRGB(lum, lum, lum);
        }
      });
    }
    // Always hide grid and coordinate axes during print / PDF capture
    this.helpersGroup.visible = false;

    // Temporarily render at high print DPI (target ~4200px on cropped/full longest side)
    const maxTex = this.renderer.capabilities?.maxTextureSize || 8192;
    const maxSafeRatio = Math.max(1, Math.floor(Math.min(maxTex, 6144) / Math.max(viewW, viewH)));
    const targetLongSide = 4200;
    const baseLongSide =
      cropRect && cropRect.width >= 10 && cropRect.height >= 10
        ? Math.max(cropRect.width, cropRect.height)
        : Math.max(viewW, viewH);
    const desiredRatio = Math.ceil(targetLongSide / Math.max(baseLongSide, 1));
    const printPixelRatio = Math.max(prevPixelRatio, Math.min(desiredRatio, maxSafeRatio, 6));

    if (printPixelRatio !== prevPixelRatio) {
      this.renderer.setPixelRatio(printPixelRatio);
      this.renderer.setSize(viewW, viewH, false);
    }

    // Force fresh synchronous render before capturing backbuffer
    this.renderer.render(this.scene, this.activeCamera);

    let dataUrl = '';
    if (cropRect && cropRect.width >= 10 && cropRect.height >= 10) {
      const scaleX = canvas.width / Math.max(viewW, 1);
      const scaleY = canvas.height / Math.max(viewH, 1);

      const sx = Math.max(0, Math.round(cropRect.left * scaleX));
      const sy = Math.max(0, Math.round(cropRect.top * scaleY));
      const sw = Math.min(canvas.width - sx, Math.max(1, Math.round(cropRect.width * scaleX)));
      const sh = Math.min(canvas.height - sy, Math.max(1, Math.round(cropRect.height * scaleY)));

      const offscreen = document.createElement('canvas');
      offscreen.width = sw;
      offscreen.height = sh;
      const ctx = offscreen.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
        dataUrl = offscreen.toDataURL('image/png');
      } else {
        dataUrl = canvas.toDataURL('image/png');
      }
    } else {
      dataUrl = canvas.toDataURL('image/png');
    }

    // Restore original viewport resolution and theme
    if (printPixelRatio !== prevPixelRatio) {
      this.renderer.setPixelRatio(prevPixelRatio);
      this.renderer.setSize(viewW, viewH, false);
    }
    if (forceWhitePaper || colorMode !== 'color') {
      if (prevTheme !== 'light' || colorMode !== 'color') {
        this.setTheme(prevTheme);
      } else {
        this.scene.background = prevBg;
      }
    }
    this.helpersGroup.visible = prevHelpers;
    this.renderer.render(this.scene, this.activeCamera);

    return dataUrl;
  }

  public setTheme(theme: 'dark' | 'light' | 'christmas' | 'christmas-light' | 'cny' | 'cny-light' | 'mothersday' | 'mothersday-light' | 'fathersday' | 'fathersday-light' | 'national' | 'national-light') {
    this.currentTheme = theme;
    const isLight = theme === 'light' || theme === 'christmas-light' || theme === 'cny-light' || theme === 'mothersday-light' || theme === 'fathersday-light' || theme === 'national-light';
    if (theme === 'christmas-light' || theme === 'cny-light' || theme === 'mothersday-light' || theme === 'fathersday-light' || theme === 'national-light') {
      this.scene.background = null;
      this.renderer.setClearColor(0x000000, 0);
    } else {
      const bgHex =
        theme === 'christmas'
          ? 0xa63437
          : theme === 'cny'
            ? 0xd32f2f
            : theme === 'mothersday'
              ? 0xb56576
              : theme === 'fathersday'
                ? 0x1b365d
                : theme === 'national'
                  ? 0x002884
                  : isLight
                    ? 0xf2eeee
                    : 0x1f1515;
      this.renderer.setClearColor(bgHex, 1);
      this.scene.background = new THREE.Color(bgHex);
    }

    // Refresh grid colors using cached bounding box (O(1))
    const box = this.cachedModelBox ? this.cachedModelBox.clone() : new THREE.Box3().setFromObject(this.modelGroup);
    if (box.isEmpty()) {
      box.set(new THREE.Vector3(-250, -250, 0), new THREE.Vector3(250, 250, 0));
    }
    this.updateGrid(box);

    // Adapt pure-white CAD lines/texts/hatches for light paper background
    const lightR = 0x0f / 255;
    const lightG = 0x17 / 255;
    const lightB = 0x2a / 255;
    this.modelGroup.traverse((obj) => {
      if (obj.userData?.isBatchedLines || obj.userData?.isBatchedFaces || obj.userData?.isBatchedText) {
        const geom = (obj as THREE.LineSegments | THREE.Mesh).geometry;
        const colAttr = geom?.getAttribute('color') as THREE.BufferAttribute | undefined;
        const orig = geom?.userData?.origColors as Float32Array | undefined;
        if (colAttr && orig) {
          const arr = colAttr.array as Float32Array;
          if (isLight) {
            for (let i = 0; i < orig.length; i += 3) {
              if (orig[i] > 0.9 && orig[i + 1] > 0.9 && orig[i + 2] > 0.9) {
                arr[i] = lightR;
                arr[i + 1] = lightG;
                arr[i + 2] = lightB;
              } else {
                arr[i] = orig[i];
                arr[i + 1] = orig[i + 1];
                arr[i + 2] = orig[i + 2];
              }
            }
          } else {
            arr.set(orig);
          }
          colAttr.needsUpdate = true;
        }
        return;
      }

      const mat = (obj as THREE.Mesh | THREE.Line).material as THREE.LineBasicMaterial | THREE.MeshBasicMaterial | undefined;
      if (!mat || Array.isArray(mat) || !mat.color) return;
      if (obj.userData?.cadEntity?.type === 'OLE_IMAGE' || obj.userData?.cadEntity?.type === 'SOLID_MESH') return;

      if (obj.userData._origColorHex === undefined) {
        obj.userData._origColorHex = mat.color.getHex();
      }
      const orig = obj.userData._origColorHex as number;
      const r = (orig >> 16) & 255;
      const g = (orig >> 8) & 255;
      const b = orig & 255;
      if (r > 230 && g > 230 && b > 230) {
        mat.color.setHex(isLight ? 0x0f172a : orig);
      } else {
        mat.color.setHex(orig);
      }
    });
    this.needsRender = true;
  }

  private addToLayer(layerName: string, obj: THREE.Object3D) {
    let grp = this.layerGroups.get(layerName);
    if (!grp) {
      grp = new THREE.Group();
      grp.name = `layer_${layerName}`;
      this.layerGroups.set(layerName, grp);
      this.modelGroup.add(grp);
    }
    grp.add(obj);
  }

  public setLayerVisibility(layerName: string, visible: boolean) {
    const grp = this.layerGroups.get(layerName);
    if (grp) {
      grp.visible = visible;
      this.needsRender = true;
    }
  }

  private getDisplayRGB(hexColor: string): { target: THREE.Color; dispR: number; dispG: number; dispB: number } {
    const target = new THREE.Color(hexColor || '#ffffff');
    const isLight = this.currentTheme === 'light' || this.currentTheme === 'christmas-light' || this.currentTheme === 'cny-light' || this.currentTheme === 'mothersday-light' || this.currentTheme === 'fathersday-light' || this.currentTheme === 'national-light';
    const isNearWhite = target.r > 0.9 && target.g > 0.9 && target.b > 0.9;
    return {
      target,
      dispR: isLight && isNearWhite ? 0x0f / 255 : target.r,
      dispG: isLight && isNearWhite ? 0x17 / 255 : target.g,
      dispB: isLight && isNearWhite ? 0x2a / 255 : target.b
    };
  }

  private applyLayerColorToBatch(
    obj: THREE.Object3D,
    hexColor: string,
    onlyEntityIds?: Set<string>
  ) {
    const geom = (obj as THREE.LineSegments | THREE.Mesh).geometry;
    const colAttr = geom?.getAttribute('color') as THREE.BufferAttribute | undefined;
    const ranges = obj.userData?.entityRanges as { endSeg: number; entity: CadEntity }[] | undefined;
    if (!colAttr || !ranges) return;

    const { target, dispR, dispG, dispB } = this.getDisplayRGB(hexColor);
    const arr = colAttr.array as Float32Array;
    const orig = (geom.userData.origColors as Float32Array | undefined) || new Float32Array(arr.length);
    const floatsPerSeg = obj.userData?.isBatchedLines ? 6 : 9;

    let prevEnd = 0;
    let changed = false;
    for (const r of ranges) {
      const match = onlyEntityIds ? onlyEntityIds.has(r.entity.id) : r.entity.color_bylayer !== false;
      if (match) {
        r.entity.color = hexColor;
        const startIdx = prevEnd * floatsPerSeg;
        const endIdx = Math.min(arr.length, r.endSeg * floatsPerSeg);
        for (let i = startIdx; i < endIdx; i += 3) {
          orig[i] = target.r;
          orig[i + 1] = target.g;
          orig[i + 2] = target.b;
          arr[i] = dispR;
          arr[i + 1] = dispG;
          arr[i + 2] = dispB;
        }
        changed = true;
      }
      prevEnd = r.endSeg;
    }

    if (changed) {
      geom.userData.origColors = orig;
      colAttr.needsUpdate = true;
    }
  }

  public setLayerColor(layerName: string, hexColor: string) {
    if (this.currentModelData?.layers?.[layerName]) {
      this.currentModelData.layers[layerName].color = hexColor;
    }
    const grp = this.layerGroups.get(layerName);
    if (!grp) return;

    const { target, dispR, dispG, dispB } = this.getDisplayRGB(hexColor);

    grp.traverse((obj) => {
      if (obj.userData?.isBatchedLines || obj.userData?.isBatchedFaces || obj.userData?.isBatchedText) {
        this.applyLayerColorToBatch(obj, hexColor);
        return;
      }

      const cadEnt = obj.userData?.cadEntity as CadEntity | undefined;
      if (cadEnt?.type === 'OLE_IMAGE') return;
      if (cadEnt && cadEnt.color_bylayer === false) return;
      if (cadEnt) cadEnt.color = hexColor;
      const mat = (obj as THREE.Mesh | THREE.Line).material as
        | THREE.LineBasicMaterial
        | THREE.MeshBasicMaterial
        | THREE.MeshStandardMaterial
        | (THREE.LineBasicMaterial | THREE.MeshBasicMaterial | THREE.MeshStandardMaterial)[]
        | undefined;
      if (!mat) return;
      obj.userData._origColorHex = target.getHex();
      const mats = Array.isArray(mat) ? mat : [mat];
      for (const m of mats) {
        if (m && 'color' in m && m.color) {
          m.color.setRGB(dispR, dispG, dispB);
        }
      }
    });

    this.needsRender = true;
  }

  public setSelectedByLayer(fallbackTargetId?: string): { updatedCount: number; updatedObject: SelectedCadObject | null } {
    const targets: CadEntity[] = [];
    this.selectedEntities.forEach((ent) => targets.push(ent));
    if (targets.length === 0 && this.selectedMesh?.userData?.cadEntity) {
      targets.push(this.selectedMesh.userData.cadEntity as CadEntity);
    }
    if (targets.length === 0 && fallbackTargetId && this.currentModelData) {
      const ents = this.currentModelData.entities;
      for (const list of [
        ents.lines || [],
        ents.circles || [],
        ents.arcs || [],
        ents.polylines || [],
        ents.faces_3d || [],
        ents.texts || [],
        ents.hatches || []
      ]) {
        const hit = list.find((e) => e.id === fallbackTargetId);
        if (hit) {
          targets.push(hit);
          break;
        }
      }
    }
    if (targets.length === 0) return { updatedCount: 0, updatedObject: null };

    const idsByLayer = new Map<string, Set<string>>();
    for (const ent of targets) {
      const layerName = ent.layer || '0';
      const layerColor = this.currentModelData?.layers?.[layerName]?.color || '#ffffff';
      ent.color_bylayer = true;
      ent.linetype = 'ByLayer';
      ent.color = layerColor;
      let set = idsByLayer.get(layerName);
      if (!set) {
        set = new Set<string>();
        idsByLayer.set(layerName, set);
      }
      set.add(ent.id);
    }

    idsByLayer.forEach((idSet, layerName) => {
      const grp = this.layerGroups.get(layerName);
      const layerColor = this.currentModelData?.layers?.[layerName]?.color || '#ffffff';
      if (!grp) return;
      const { target, dispR, dispG, dispB } = this.getDisplayRGB(layerColor);

      grp.traverse((obj) => {
        if (obj.userData?.isBatchedLines || obj.userData?.isBatchedFaces || obj.userData?.isBatchedText) {
          this.applyLayerColorToBatch(obj, layerColor, idSet);
          return;
        }
        const cadEnt = obj.userData?.cadEntity as CadEntity | undefined;
        if (cadEnt && idSet.has(cadEnt.id) && cadEnt.type !== 'OLE_IMAGE') {
          const mat = (obj as THREE.Mesh | THREE.Line).material as
            | THREE.LineBasicMaterial
            | THREE.MeshBasicMaterial
            | THREE.MeshStandardMaterial
            | (THREE.LineBasicMaterial | THREE.MeshBasicMaterial | THREE.MeshStandardMaterial)[]
            | undefined;
          if (!mat) return;
          obj.userData._origColorHex = target.getHex();
          const mats = Array.isArray(mat) ? mat : [mat];
          for (const m of mats) {
            if (m && 'color' in m && m.color) {
              m.color.setRGB(dispR, dispG, dispB);
            }
          }
        }
      });
    });

    const last = targets[targets.length - 1];
    const updatedInfo = this.entityToSelectedInfo(last);
    this.clearSelection();
    return { updatedCount: targets.length, updatedObject: updatedInfo };
  }

  public fitToModel(view?: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso') {
    const box = this.cachedModelBox ? this.cachedModelBox.clone() : new THREE.Box3().setFromObject(this.modelGroup);
    if (box.isEmpty()) {
      box.set(new THREE.Vector3(-50, -50, -10), new THREE.Vector3(50, 50, 10));
    }
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 10);
    const adaptiveFar = Math.max(1_000_000, maxDim * 25);
    this.camera.near = Math.max(0.1, maxDim * 0.0001);
    this.camera.far = adaptiveFar;
    this.camera.updateProjectionMatrix();
    this.orthoCamera.near = -adaptiveFar;
    this.orthoCamera.far = adaptiveFar;
    this.orthoCamera.updateProjectionMatrix();

    let targetView = view;
    if (!targetView) {
      const is2D = size.z < 1e-2 || size.z / Math.max(size.x, size.y, 1) < 0.01;
      targetView = is2D && (this.currentModelData?.format === 'dwg' || this.currentModelData?.category === 'autocad')
        ? 'front'
        : 'iso';
    }
    this.controls.fitToBounds(box, targetView);
    this.needsRender = true;
  }

  public toggleCamera() {
    this.isOrtho = !this.isOrtho;
    const oldCam = this.activeCamera;
    this.activeCamera = this.isOrtho ? this.orthoCamera : this.camera;
    this.activeCamera.position.copy(oldCam.position);
    this.activeCamera.rotation.copy(oldCam.rotation);
    this.controls.camera = this.activeCamera;
    this.controls.updateCamera();
    return this.isOrtho;
  }

  public toggleGrid() {
    this.helpersGroup.visible = !this.helpersGroup.visible;
    this.needsRender = true;
    return this.helpersGroup.visible;
  }

  public setSectionClipping(enabled: boolean, distance = 0, axis: 'x' | 'y' | 'z' = 'z') {
    this.clippingEnabled = enabled;
    const normal = new THREE.Vector3(
      axis === 'x' ? 1 : 0,
      axis === 'y' ? 1 : 0,
      axis === 'z' ? 1 : 0
    );
    this.clippingPlane.set(normal, distance);

    const planes = enabled ? [this.clippingPlane] : [];
    this.modelGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.material) {
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => (m.clippingPlanes = planes));
        } else {
          mesh.material.clippingPlanes = planes;
        }
      }
    });
    this.needsRender = true;
  }

  public clearModel() {
    this.clearSelection();
    this.cachedModelBox = null;
    this.snapPoints = [];
    this.snapPointsDirty = false;
    this.layerGroups.clear();
    const disposedTextures = new Set<THREE.Texture>();
    this.modelGroup.traverse((obj) => {
      const geom = (obj as THREE.Mesh | THREE.Line).geometry;
      if (geom) geom.dispose();
      const mat = (obj as THREE.Mesh | THREE.Line).material;
      if (mat) {
        const mats = Array.isArray(mat) ? mat : [mat];
        for (const m of mats) {
          const map = (m as THREE.MeshBasicMaterial).map;
          if (map && !disposedTextures.has(map)) {
            disposedTextures.add(map);
            map.dispose();
          }
          m.dispose();
        }
      }
    });
    while (this.modelGroup.children.length > 0) {
      const obj = this.modelGroup.children[0];
      this.modelGroup.remove(obj);
    }
    this.needsRender = true;
  }

  public dispose() {
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    window.removeEventListener('resize', this.onWindowResize);
    this.controls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement && this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
  }
}
