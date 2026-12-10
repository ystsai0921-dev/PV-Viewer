import * as THREE from 'three';

export interface CadControlsOptions {
  domElement: HTMLElement;
  camera: THREE.Camera;
  target?: THREE.Vector3;
  onSelect?: (event: MouseEvent, raycaster: THREE.Raycaster) => void;
  onContextMenu?: (event: MouseEvent, raycaster: THREE.Raycaster) => void;
  onCameraChange?: () => void;
  onZoomWindowChange?: (rect: { left: number; top: number; width: number; height: number } | null) => void;
  onSelectBoxChange?: (rect: { left: number; top: number; width: number; height: number; crossing: boolean } | null) => void;
  onSelectBoxComplete?: (rect: { left: number; top: number; width: number; height: number; crossing: boolean }, additive: boolean) => void;
  onPrintWindowChange?: (rect: { left: number; top: number; width: number; height: number } | null) => void;
  onPrintWindowComplete?: (rect: { left: number; top: number; width: number; height: number }) => void;
  onModeExit?: () => void;
  onHoverMove?: (event: PointerEvent, raycaster: THREE.Raycaster, ndc: THREE.Vector2) => void;
}

export class CadControls {
  public domElement: HTMLElement;
  public camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  public target: THREE.Vector3;

  private isMiddleDown = false;
  private isShiftDown = false;
  private isLeftDown = false;
  private startPointer = new THREE.Vector2();
  private prevPointer = new THREE.Vector2();
  private raycaster = new THREE.Raycaster();

  public onSelect?: (event: MouseEvent, raycaster: THREE.Raycaster) => void;
  public onContextMenu?: (event: MouseEvent, raycaster: THREE.Raycaster) => void;
  public onCameraChange?: () => void;
  public onZoomWindowChange?: (rect: { left: number; top: number; width: number; height: number } | null) => void;
  public onSelectBoxChange?: (rect: { left: number; top: number; width: number; height: number; crossing: boolean } | null) => void;
  public onSelectBoxComplete?: (rect: { left: number; top: number; width: number; height: number; crossing: boolean }, additive: boolean) => void;
  public onPrintWindowChange?: (rect: { left: number; top: number; width: number; height: number } | null) => void;
  public onPrintWindowComplete?: (rect: { left: number; top: number; width: number; height: number }) => void;
  public onModeExit?: () => void;
  public onHoverMove?: (event: PointerEvent, raycaster: THREE.Raycaster, ndc: THREE.Vector2) => void;

  // Orbit control spherical coordinates
  private spherical = new THREE.Spherical();
  private sphericalDelta = new THREE.Spherical();
  private panOffset = new THREE.Vector3();

  // Damping / smooth animation
  public enableDamping = true;
  public dampingFactor = 0.15;
  public rotateSpeed = 1.0;
  public panSpeed = 1.0;
  public zoomSpeed = 1.2;

  private hasDraggedLeft = false;
  public interactionMode: 'select' | 'boxselect' | 'orbit' | 'pan' | 'zoomwindow' | 'printwindow' = 'select';
  public printRatioMode: 'free' | 'a_landscape' | 'a_portrait' = 'free';
  public isRotationLocked = false;

  constructor(options: CadControlsOptions) {
    this.domElement = options.domElement;
    this.camera = options.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    this.target = options.target ? options.target.clone() : new THREE.Vector3(0, 0, 0);
    this.onSelect = options.onSelect;
    this.onContextMenu = options.onContextMenu;
    this.onCameraChange = options.onCameraChange;
    this.onZoomWindowChange = options.onZoomWindowChange;
    this.onSelectBoxChange = options.onSelectBoxChange;
    this.onSelectBoxComplete = options.onSelectBoxComplete;
    this.onPrintWindowChange = options.onPrintWindowChange;
    this.onPrintWindowComplete = options.onPrintWindowComplete;
    this.onModeExit = options.onModeExit;
    this.onHoverMove = options.onHoverMove;

    this.raycaster.params.Line = { threshold: 2.0 };
    this.raycaster.params.Points = { threshold: 2.0 };

    this.updateSphericalFromCamera();
    this.bindEvents();
  }

  private updateSphericalFromCamera() {
    const offset = new THREE.Vector3().copy(this.camera.position).sub(this.target);
    this.spherical.setFromVector3(offset);
  }

  private bindEvents() {
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.domElement.addEventListener('wheel', this.onWheel, { passive: false });
    this.domElement.addEventListener('contextmenu', this.onPreventDefaultContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  public dispose() {
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.domElement.removeEventListener('wheel', this.onWheel);
    this.domElement.removeEventListener('contextmenu', this.onPreventDefaultContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  private onPreventDefaultContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const coords = this.getNormalizedCoords(e.clientX, e.clientY);
    this.raycaster.setFromCamera(coords, this.camera);
    if (this.onContextMenu) {
      this.onContextMenu(e, this.raycaster);
    }
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Shift') {
      this.isShiftDown = true;
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    if (e.key === 'Shift') {
      this.isShiftDown = false;
    }
  };

  private getNormalizedCoords(clientX: number, clientY: number): THREE.Vector2 {
    const rect = this.domElement.getBoundingClientRect();
    return new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
  }

  private onPointerDown = (e: PointerEvent) => {
    this.startPointer.set(e.clientX, e.clientY);
    this.prevPointer.set(e.clientX, e.clientY);

    // Button 0: Left click
    if (e.button === 0) {
      this.isLeftDown = true;
      this.hasDraggedLeft = false;
      if (this.interactionMode === 'orbit' || this.interactionMode === 'pan') {
        this.domElement.style.cursor = 'grabbing';
      }
    }

    // Button 1: Middle button -> Orbit or Shift+Pan
    if (e.button === 1) {
      this.isMiddleDown = true;
      this.isShiftDown = e.shiftKey;
      e.preventDefault();
    }

    // Button 2: Right click -> handled on 'contextmenu' event so pointerdown outside-click listeners don't race
    if (e.button === 2) {
      e.preventDefault();
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    const deltaX = e.clientX - this.prevPointer.x;
    const deltaY = e.clientY - this.prevPointer.y;
    this.prevPointer.set(e.clientX, e.clientY);

    // Check if left button was dragged
    if (this.isLeftDown) {
      const dist = Math.hypot(e.clientX - this.startPointer.x, e.clientY - this.startPointer.y);
      if (dist > 4) {
        this.hasDraggedLeft = true;
      }

      // Left-drag Orbit, Pan, or Zoom Window when mode is active
      if (this.interactionMode === 'orbit') {
        e.preventDefault();
        this.orbit(deltaX, deltaY);
        this.updateCamera();
        return;
      } else if (this.interactionMode === 'pan') {
        e.preventDefault();
        this.pan(deltaX, deltaY);
        this.updateCamera();
        return;
      } else if (this.interactionMode === 'zoomwindow' || this.interactionMode === 'boxselect') {
        e.preventDefault();
        const rect = this.domElement.getBoundingClientRect();
        const left = Math.min(this.startPointer.x, e.clientX) - rect.left;
        const top = Math.min(this.startPointer.y, e.clientY) - rect.top;
        const width = Math.abs(e.clientX - this.startPointer.x);
        const height = Math.abs(e.clientY - this.startPointer.y);
        if (this.interactionMode === 'zoomwindow') {
          this.onZoomWindowChange?.({ left, top, width, height });
        } else if (this.hasDraggedLeft) {
          this.onSelectBoxChange?.({ left, top, width, height, crossing: e.clientX < this.startPointer.x });
        }
        return;
      } else if (this.interactionMode === 'printwindow') {
        e.preventDefault();
        const box = this.computePrintRect(e.clientX, e.clientY);
        if (this.onPrintWindowChange) {
          this.onPrintWindowChange(box);
        }
        return;
      }
    }

    // Middle button navigation
    if (this.isMiddleDown) {
      e.preventDefault();
      const isPanning = this.isShiftDown || e.shiftKey || this.isRotationLocked;

      if (isPanning) {
        // Shift + Middle button (or Middle button while rotation is locked): Pan (平移視角)
        this.pan(deltaX, deltaY);
      } else {
        // Middle button: Orbit (旋轉視角)
        this.orbit(deltaX, deltaY);
      }
      this.updateCamera();
      return;
    }

    if (this.onHoverMove && this.interactionMode === 'select') {
      const coords = this.getNormalizedCoords(e.clientX, e.clientY);
      this.raycaster.setFromCamera(coords, this.camera);
      this.onHoverMove(e, this.raycaster, coords);
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    // Left click release (選取物件 / 局部放大)
    if (e.button === 0 && this.isLeftDown) {
      this.isLeftDown = false;
      this.updateCursor();

      if (this.interactionMode === 'zoomwindow') {
        if (this.onZoomWindowChange) {
          this.onZoomWindowChange(null);
        }
        const dist = Math.hypot(e.clientX - this.startPointer.x, e.clientY - this.startPointer.y);
        if (dist >= 8) {
          this.performZoomToWindow(this.startPointer.x, this.startPointer.y, e.clientX, e.clientY);
        }
        this.setInteractionMode('select');
        if (this.onModeExit) {
          this.onModeExit();
        }
        return;
      }

      if (this.interactionMode === 'printwindow') {
        if (this.onPrintWindowChange) {
          this.onPrintWindowChange(null);
        }
        const box = this.computePrintRect(e.clientX, e.clientY);
        this.setInteractionMode('select');
        if (this.onModeExit) {
          this.onModeExit();
        }
        if (box.width >= 10 && box.height >= 10 && this.onPrintWindowComplete) {
          this.onPrintWindowComplete(box);
        }
        return;
      }

      if (this.interactionMode === 'boxselect') {
        this.onSelectBoxChange?.(null);
        if (this.hasDraggedLeft) {
          const rect = this.domElement.getBoundingClientRect();
          const left = Math.min(this.startPointer.x, e.clientX) - rect.left;
          const top = Math.min(this.startPointer.y, e.clientY) - rect.top;
          const width = Math.abs(e.clientX - this.startPointer.x);
          const height = Math.abs(e.clientY - this.startPointer.y);
          this.onSelectBoxComplete?.(
            { left, top, width, height, crossing: e.clientX < this.startPointer.x },
            e.shiftKey || e.ctrlKey
          );
        } else {
          const coords = this.getNormalizedCoords(e.clientX, e.clientY);
          this.raycaster.setFromCamera(coords, this.camera);
          this.onSelect?.(e, this.raycaster);
        }
        return;
      }

      if (this.interactionMode === 'select' && !this.hasDraggedLeft) {
        const coords = this.getNormalizedCoords(e.clientX, e.clientY);
        this.raycaster.setFromCamera(coords, this.camera);
        if (this.onSelect) {
          this.onSelect(e, this.raycaster);
        }
      }
    }

    if (e.button === 1) {
      this.isMiddleDown = false;
    }
  };

  private performZoomToWindow(x1: number, y1: number, x2: number, y2: number) {
    const rect = this.domElement.getBoundingClientRect();
    const viewW = Math.max(rect.width, 1);
    const viewH = Math.max(rect.height, 1);

    const startX = x1 - rect.left;
    const startY = y1 - rect.top;
    const endX = x2 - rect.left;
    const endY = y2 - rect.top;

    const boxW = Math.max(Math.abs(endX - startX), 10);
    const boxH = Math.max(Math.abs(endY - startY), 10);
    const centerX = (startX + endX) / 2;
    const centerY = (startY + endY) / 2;

    const zoomRatio = Math.min(viewW / boxW, viewH / boxH);
    if (zoomRatio <= 1.05) return;

    const ndcX = (centerX / viewW) * 2 - 1;
    const ndcY = -(centerY / viewH) * 2 + 1;

    const centerRay = new THREE.Raycaster();
    centerRay.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    const camDir = new THREE.Vector3();
    this.camera.getWorldDirection(camDir);
    const focusPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, this.target);
    const hitPoint = new THREE.Vector3();
    if (!centerRay.ray.intersectPlane(focusPlane, hitPoint)) {
      hitPoint.copy(this.target);
    }

    this.target.copy(hitPoint);

    if ((this.camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      this.spherical.radius = Math.max(this.spherical.radius / zoomRatio, 0.5);
    } else {
      const ortho = this.camera as THREE.OrthographicCamera;
      ortho.zoom = Math.max(ortho.zoom * zoomRatio, 0.01);
      ortho.updateProjectionMatrix();
    }

    this.updateCamera();
  }

  private computePrintRect(clientX: number, clientY: number): { left: number; top: number; width: number; height: number } {
    const rect = this.domElement.getBoundingClientRect();
    const startRelX = this.startPointer.x - rect.left;
    const startRelY = this.startPointer.y - rect.top;
    const dx = clientX - this.startPointer.x;
    const dy = clientY - this.startPointer.y;
    const rawW = Math.abs(dx);
    const rawH = Math.abs(dy);

    if (this.printRatioMode === 'free') {
      return {
        left: Math.min(startRelX, clientX - rect.left),
        top: Math.min(startRelY, clientY - rect.top),
        width: rawW,
        height: rawH
      };
    }

    const targetRatio = this.printRatioMode === 'a_landscape' ? Math.SQRT2 : 1 / Math.SQRT2;
    let w = rawW;
    let h = rawH;
    if (rawW / Math.max(rawH, 1) > targetRatio) {
      h = rawW / targetRatio;
    } else {
      w = rawH * targetRatio;
    }
    const left = dx >= 0 ? startRelX : startRelX - w;
    const top = dy >= 0 ? startRelY : startRelY - h;
    return { left, top, width: w, height: h };
  }

  public setPrintRatioMode(ratio: 'free' | 'a_landscape' | 'a_portrait') {
    this.printRatioMode = ratio;
  }

  public setRotationLocked(locked: boolean) {
    this.isRotationLocked = locked;
    if (locked && this.interactionMode === 'orbit') {
      this.setInteractionMode('select');
    }
  }

  public setInteractionMode(mode: 'select' | 'boxselect' | 'orbit' | 'pan' | 'zoomwindow' | 'printwindow') {
    if (mode === 'orbit' && this.isRotationLocked) {
      return;
    }
    this.interactionMode = mode;
    if (mode !== 'zoomwindow' && this.onZoomWindowChange) {
      this.onZoomWindowChange(null);
    }
    if (mode !== 'boxselect' && this.onSelectBoxChange) {
      this.onSelectBoxChange(null);
    }
    if (mode !== 'printwindow' && this.onPrintWindowChange) {
      this.onPrintWindowChange(null);
    }
    this.updateCursor();
  }

  private updateCursor() {
    if (this.interactionMode === 'orbit') {
      this.domElement.style.cursor = 'grab';
    } else if (this.interactionMode === 'pan') {
      this.domElement.style.cursor = 'move';
    } else if (this.interactionMode === 'zoomwindow' || this.interactionMode === 'printwindow' || this.interactionMode === 'boxselect') {
      this.domElement.style.cursor = 'crosshair';
    } else {
      this.domElement.style.cursor = 'default';
    }
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1 / this.zoomSpeed : this.zoomSpeed;
    this.zoom(factor);
    this.updateCamera();
  };

  public orbit(deltaX: number, deltaY: number) {
    if (this.isRotationLocked) return;
    const element = this.domElement;
    const angleX = -((2 * Math.PI * deltaX) / element.clientWidth) * this.rotateSpeed;
    const angleY = -((2 * Math.PI * deltaY) / element.clientHeight) * this.rotateSpeed;

    this.sphericalDelta.theta += angleX;
    this.sphericalDelta.phi += angleY;
  }

  public pan(deltaX: number, deltaY: number) {
    const element = this.domElement;
    const offset = new THREE.Vector3();

    if ((this.camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      const cam = this.camera as THREE.PerspectiveCamera;
      const targetDistance = this.camera.position.distanceTo(this.target);
      const targetHeight = 2 * Math.tan((cam.fov * Math.PI) / 360) * targetDistance;
      const targetWidth = targetHeight * cam.aspect;

      const xDist = -(deltaX / element.clientWidth) * targetWidth * this.panSpeed;
      const yDist = (deltaY / element.clientHeight) * targetHeight * this.panSpeed;

      const vLeft = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0).multiplyScalar(xDist);
      const vUp = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 1).multiplyScalar(yDist);
      offset.add(vLeft).add(vUp);
    } else {
      const ortho = this.camera as THREE.OrthographicCamera;
      const width = (ortho.right - ortho.left) / ortho.zoom;
      const height = (ortho.top - ortho.bottom) / ortho.zoom;

      const xDist = -(deltaX / element.clientWidth) * width * this.panSpeed;
      const yDist = (deltaY / element.clientHeight) * height * this.panSpeed;

      const vLeft = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0).multiplyScalar(xDist);
      const vUp = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 1).multiplyScalar(yDist);
      offset.add(vLeft).add(vUp);
    }

    this.panOffset.add(offset);
  }

  public zoom(factor: number) {
    if ((this.camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      this.spherical.radius = Math.max(0.1, this.spherical.radius * factor);
    } else {
      const ortho = this.camera as THREE.OrthographicCamera;
      ortho.zoom = Math.max(0.01, ortho.zoom / factor);
      ortho.updateProjectionMatrix();
    }
  }

  public updateCamera() {
    this.target.add(this.panOffset);
    this.panOffset.set(0, 0, 0);

    this.spherical.theta += this.sphericalDelta.theta;
    this.spherical.phi += this.sphericalDelta.phi;

    // Prevent pole lock
    this.spherical.phi = Math.max(0.001, Math.min(Math.PI - 0.001, this.spherical.phi));

    this.sphericalDelta.set(0, 0, 0);

    const offset = new THREE.Vector3().setFromSpherical(this.spherical);
    this.camera.position.copy(this.target).add(offset);
    this.camera.lookAt(this.target);

    // Dynamically adapt camera near/far planes to scene distance so huge CAD drawings
    // (millions of mm/units wide) are never clipped by a fixed far plane
    const r = Math.max(this.spherical.radius, 1);
    if ((this.camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      const persp = this.camera as THREE.PerspectiveCamera;
      const desiredFar = Math.max(1_000_000, r * 12);
      const desiredNear = Math.max(0.1, r * 0.0001);
      if (
        persp.far < r * 4 ||
        Math.abs(persp.far - desiredFar) > desiredFar * 0.4 ||
        Math.abs(persp.near - desiredNear) > desiredNear * 0.4
      ) {
        persp.near = desiredNear;
        persp.far = desiredFar;
        persp.updateProjectionMatrix();
      }
    } else if ((this.camera as THREE.OrthographicCamera).isOrthographicCamera) {
      const ortho = this.camera as THREE.OrthographicCamera;
      const desiredFar = Math.max(1_000_000, r * 12);
      if (ortho.far < r * 4 || Math.abs(ortho.far - desiredFar) > desiredFar * 0.4) {
        ortho.near = -desiredFar;
        ortho.far = desiredFar;
        ortho.updateProjectionMatrix();
      }
    }

    if (this.onCameraChange) {
      this.onCameraChange();
    }
  }

  public fitToBounds(box: THREE.Box3, view: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso' = 'iso') {
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 10);

    this.target.copy(center);

    const persp = this.camera as THREE.PerspectiveCamera;
    const vFov = ((persp.fov || 45) * Math.PI) / 180;
    const aspect = persp.aspect || 1.6;
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);

    const distV = (Math.max(size.y, 10) / 2) / Math.tan(vFov / 2);
    const distH = (Math.max(size.x, 10) / 2) / Math.tan(hFov / 2);
    const cameraDist = Math.max(distV, distH, maxDim * 0.8) * 1.15;

    this.spherical.radius = Math.max(cameraDist, 20);
    this.setStandardView(view);
  }

  public setStandardView(view: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso') {
    const r = this.spherical.radius || 100;
    switch (view) {
      case 'top':
        this.spherical.set(r, 0.001, 0);
        break;
      case 'bottom':
        this.spherical.set(r, Math.PI - 0.001, 0);
        break;
      case 'front':
        this.spherical.set(r, Math.PI / 2, 0);
        break;
      case 'back':
        this.spherical.set(r, Math.PI / 2, Math.PI);
        break;
      case 'left':
        this.spherical.set(r, Math.PI / 2, -Math.PI / 2);
        break;
      case 'right':
        this.spherical.set(r, Math.PI / 2, Math.PI / 2);
        break;
      case 'iso':
      default:
        this.spherical.set(r, Math.PI / 3, Math.PI / 4);
        break;
    }
    this.updateCamera();
  }
}
