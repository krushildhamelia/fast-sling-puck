import * as THREE from 'three';
import { BOARD } from './physics.js';
import { getBoardTheme, getPuckTheme, getTrailTheme } from './catalog.js';
import {
  createBoardDeckTexture,
  createFrameWoodTexture,
  createPuckCapTexture,
  createTableMatTexture,
} from './textures.js';

/**
 * Single-WebGL-context Three.js 3D renderer for Fast Sling Puck.
 * Reused seamlessly across title showcase, active play, split-screen,
 * online flipped camera, and live Shop/Customize 3D board previews!
 */
export class BoardRenderer3D {
  constructor(canvas, sim) {
    this.canvas = canvas;
    this.sim = sim;
    this.boardTheme = getBoardTheme('moopok_classic');
    this.puckTheme = getPuckTheme('classic_wood');
    this.trailTheme = getTrailTheme('chalk_dust');

    this.viewMode = 'menu'; // 'menu' | 'solo' | 'online_host' | 'online_guest' | 'local_split' | 'shop'
    this.debugEnabled = false;
    this.shakeAmp = 0;
    this.menuAngle = 0;
    this.gateFlash = 0;
    this.gateFlashColor = new THREE.Color('#4ade80');

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(this.boardTheme.materials.tableColor);
    this.scene.fog = new THREE.FogExp2(this.boardTheme.materials.tableColor, 0.016);

    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.5, 120);
    this.camPos = new THREE.Vector3(0, 19, 13);
    this.camTarget = new THREE.Vector3(0, 0, 0);
    this.camUp = new THREE.Vector3(0, 1, 0);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.raycaster = new THREE.Raycaster();
    this.boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BOARD.puckHeight * 0.5);

    this._initLights();
    this._initTableAndBoard();
    this._initElasticBands();
    this._initPucks();
    this._initAimPreviews();
    this._initParticlesAndTrails();
    this._initDebugGroup();

    this.applyThemes(this.boardTheme.id, this.puckTheme.id, this.trailTheme.id);
    this.resize();
  }

  _initLights() {
    this.hemiLight = new THREE.HemisphereLight('#fff3df', '#3c2e22', 0.92);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight('#fff4e0', 1.35);
    this.keyLight.position.set(7.5, 19, 9.5);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 4;
    this.keyLight.shadow.camera.far = 48;
    const d = 13.5;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight('#8ab8d6', 0.42);
    this.rimLight.position.set(-10, 11, -12);
    this.scene.add(this.rimLight);
  }

  _initTableAndBoard() {
    this.tableGroup = new THREE.Group();
    this.scene.add(this.tableGroup);

    // Wide tabletop mat underneath the wooden board
    const tableGeo = new THREE.PlaneGeometry(78, 78);
    this.tableMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0.0 });
    const tableMesh = new THREE.Mesh(tableGeo, this.tableMat);
    tableMesh.rotation.x = -Math.PI / 2;
    tableMesh.position.y = -0.78;
    tableMesh.receiveShadow = true;
    this.tableGroup.add(tableMesh);

    this.boardGroup = new THREE.Group();
    this.scene.add(this.boardGroup);

    // Base slab & playing deck
    const innerW = BOARD.halfWidth * 2;
    const innerL = BOARD.halfLength * 2;
    const railT = 0.68;
    const railH = 1.04;

    const baseGeo = new THREE.BoxGeometry(innerW + railT * 2 + 0.16, 0.72, innerL + railT * 2 + 0.16);
    this.frameMat = new THREE.MeshStandardMaterial({ roughness: 0.36, metalness: 0.04 });
    const baseMesh = new THREE.Mesh(baseGeo, this.frameMat);
    baseMesh.position.y = -0.4;
    baseMesh.receiveShadow = true;
    baseMesh.castShadow = true;
    this.boardGroup.add(baseMesh);

    // Smooth playing deck
    const deckGeo = new THREE.PlaneGeometry(innerW + 0.08, innerL + 0.08);
    this.deckMat = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.02 });
    this.deckMesh = new THREE.Mesh(deckGeo, this.deckMat);
    this.deckMesh.rotation.x = -Math.PI / 2;
    this.deckMesh.position.y = 0.002;
    this.deckMesh.receiveShadow = true;
    this.boardGroup.add(this.deckMesh);

    // Outer solid wood rails
    const sideRailGeo = new THREE.BoxGeometry(railT, railH, innerL + railT * 2);
    const leftRail = new THREE.Mesh(sideRailGeo, this.frameMat);
    leftRail.position.set(-(BOARD.halfWidth + railT / 2), railH / 2 - 0.18, 0);
    leftRail.castShadow = true;
    leftRail.receiveShadow = true;
    this.boardGroup.add(leftRail);

    const rightRail = leftRail.clone();
    rightRail.position.x = BOARD.halfWidth + railT / 2;
    this.boardGroup.add(rightRail);

    const endRailGeo = new THREE.BoxGeometry(innerW, railH, railT);
    const topRail = new THREE.Mesh(endRailGeo, this.frameMat);
    topRail.position.set(0, railH / 2 - 0.18, -(BOARD.halfLength + railT / 2));
    topRail.castShadow = true;
    topRail.receiveShadow = true;
    this.boardGroup.add(topRail);

    const bottomRail = topRail.clone();
    bottomRail.position.z = BOARD.halfLength + railT / 2;
    this.boardGroup.add(bottomRail);

    // Center divider bridge with narrow authentic gate cutout
    this.dividerMat = new THREE.MeshStandardMaterial({ roughness: 0.36, metalness: 0.05 });
    this.gateCapMat = new THREE.MeshStandardMaterial({ roughness: 0.28, metalness: 0.45 });

    const segWidth = BOARD.halfWidth - BOARD.gateHalfWidth;
    const divH = 0.92;
    const divD = BOARD.dividerHalfThick * 2;
    const leftDivGeo = new THREE.BoxGeometry(segWidth, divH, divD);

    const leftDiv = new THREE.Mesh(leftDivGeo, this.dividerMat);
    leftDiv.position.set(-(BOARD.gateHalfWidth + segWidth / 2), divH / 2 - 0.04, 0);
    leftDiv.castShadow = true;
    leftDiv.receiveShadow = true;
    this.boardGroup.add(leftDiv);

    const rightDiv = leftDiv.clone();
    rightDiv.position.x = BOARD.gateHalfWidth + segWidth / 2;
    this.boardGroup.add(rightDiv);

    // Top arched accent caps framing the narrow center gate
    const capGeo = new THREE.BoxGeometry(segWidth + 0.06, 0.09, divD + 0.08);
    const leftCap = new THREE.Mesh(capGeo, this.gateCapMat);
    leftCap.position.set(leftDiv.position.x, divH - 0.02, 0);
    this.boardGroup.add(leftCap);

    const rightCap = leftCap.clone();
    rightCap.position.x = rightDiv.position.x;
    this.boardGroup.add(rightCap);

    // Gate jamb rounded bumpers (exact visual match to collision corners!)
    const jambGeo = new THREE.CylinderGeometry(0.14, 0.14, divH + 0.06, 16);
    [-1, 1].forEach((sideX) => {
      const jamb = new THREE.Mesh(jambGeo, this.gateCapMat);
      jamb.position.set(sideX * BOARD.gateHalfWidth, divH / 2 - 0.02, 0);
      jamb.castShadow = true;
      this.boardGroup.add(jamb);
    });

    // Subtle glowing gate floor strip that pulses when a puck zips through
    const stripGeo = new THREE.PlaneGeometry(BOARD.gateHalfWidth * 2 - 0.08, 0.65);
    this.gateFloorMat = new THREE.MeshBasicMaterial({
      color: '#4ade80',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    const gateStrip = new THREE.Mesh(stripGeo, this.gateFloorMat);
    gateStrip.rotation.x = -Math.PI / 2;
    gateStrip.position.y = 0.014;
    this.boardGroup.add(gateStrip);

    // Corner decorative brass pins
    this.pegMat = new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.7 });
    const pinGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12);
    const cx = BOARD.halfWidth + railT * 0.5;
    const cz = BOARD.halfLength + railT * 0.5;
    [[-cx, -cz], [cx, -cz], [-cx, cz], [cx, cz]].forEach(([px, pz]) => {
      const pin = new THREE.Mesh(pinGeo, this.pegMat);
      pin.position.set(px, railH - 0.16, pz);
      this.boardGroup.add(pin);
    });

    // Elastic band side anchor pegs & recessed grommets
    const pegGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.42, 16);
    const grommetGeo = new THREE.TorusGeometry(0.18, 0.045, 8, 18);
    [-1, 1].forEach((sideZ) => {
      [-1, 1].forEach((sideX) => {
        const peg = new THREE.Mesh(pegGeo, this.pegMat);
        peg.position.set(sideX * (BOARD.halfWidth + 0.14), 0.34, sideZ * BOARD.bandZ);
        peg.castShadow = true;
        this.boardGroup.add(peg);

        const grommet = new THREE.Mesh(grommetGeo, this.pegMat);
        grommet.rotation.y = Math.PI / 2;
        grommet.position.set(sideX * BOARD.halfWidth, 0.3, sideZ * BOARD.bandZ);
        this.boardGroup.add(grommet);
      });
    });

    // Subtle wooden tabletop rubber feet
    const footGeo = new THREE.CylinderGeometry(0.45, 0.5, 0.12, 16);
    const footMat = new THREE.MeshStandardMaterial({ color: '#1b1a18', roughness: 0.9 });
    [[-3.8, -6.5], [3.8, -6.5], [-3.8, 6.5], [3.8, 6.5]].forEach(([fx, fz]) => {
      const foot = new THREE.Mesh(footGeo, footMat);
      foot.position.set(fx, -0.74, fz);
      this.boardGroup.add(foot);
    });
  }

  _initElasticBands() {
    this.cordMat1 = new THREE.MeshStandardMaterial({
      color: '#c93a2b',
      roughness: 0.5,
      metalness: 0.08,
    });
    this.cordMat2 = this.cordMat1.clone();

    const makeBandMesh = (mat) => {
      const segs = 24;
      const pts = [];
      for (let i = 0; i <= segs; i++) {
        pts.push(new THREE.Vector3(-BOARD.halfWidth + (i / segs) * BOARD.halfWidth * 2, 0.27, 0));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const geo = new THREE.TubeGeometry(curve, segs, 0.075, 8, false);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      this.boardGroup.add(mesh);
      return mesh;
    };

    this.bandMeshes = {
      1: makeBandMesh(this.cordMat1),
      2: makeBandMesh(this.cordMat2),
    };
  }

  _initPucks() {
    this.puckMeshes = new Map();
    this.puckShadows = new Map();
    this.puckMatP1Side = new THREE.MeshStandardMaterial({ roughness: 0.36, metalness: 0.04 });
    this.puckMatP1Top = new THREE.MeshStandardMaterial({ roughness: 0.34, metalness: 0.04 });
    this.puckMatP2Side = new THREE.MeshStandardMaterial({ roughness: 0.36, metalness: 0.06 });
    this.puckMatP2Top = new THREE.MeshStandardMaterial({ roughness: 0.34, metalness: 0.06 });

    // Chamfered lathe puck geometry for rich light catch & realistic wood-disc silhouette
    const r = BOARD.puckRadius;
    const h = BOARD.puckHeight;
    const cylGeo = new THREE.CylinderGeometry(r * 0.96, r, h, 32);
    const capGeo = new THREE.CylinderGeometry(r * 0.93, r * 0.93, 0.02, 32);
    const ringGeo = new THREE.TorusGeometry(r * 0.72, 0.022, 8, 32);
    const shadowGeo = new THREE.CircleGeometry(r * 1.12, 24);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });

    for (const puck of this.sim.pucks) {
      const grp = new THREE.Group();
      const sideMat = puck.owner === 1 ? this.puckMatP1Side : this.puckMatP2Side;
      const topMat = puck.owner === 1 ? this.puckMatP1Top : this.puckMatP2Top;

      const body = new THREE.Mesh(cylGeo, sideMat);
      body.castShadow = true;
      body.receiveShadow = true;
      grp.add(body);

      const cap = new THREE.Mesh(capGeo, topMat);
      cap.position.y = h / 2 + 0.002;
      grp.add(cap);

      const bezel = new THREE.Mesh(ringGeo, sideMat);
      bezel.rotation.x = Math.PI / 2;
      bezel.position.y = h / 2 + 0.014;
      grp.add(bezel);

      this.boardGroup.add(grp);
      this.puckMeshes.set(puck.id, grp);

      const sh = new THREE.Mesh(shadowGeo, shadowMat);
      sh.rotation.x = -Math.PI / 2;
      sh.position.y = 0.01;
      this.boardGroup.add(sh);
      this.puckShadows.set(puck.id, sh);
    }
  }

  _initAimPreviews() {
    this.aimDots = { 1: [], 2: [] };
    this.powerRings = {};
    const dotGeo = new THREE.SphereGeometry(0.105, 10, 10);
    const ringGeo = new THREE.RingGeometry(BOARD.puckRadius * 1.08, BOARD.puckRadius * 1.24, 32);

    [1, 2].forEach((side) => {
      for (let i = 0; i < 16; i++) {
        const mat = new THREE.MeshBasicMaterial({
          color: '#fef08a',
          transparent: true,
          opacity: 0.0,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(dotGeo, mat);
        mesh.position.y = 0.28;
        this.boardGroup.add(mesh);
        this.aimDots[side].push(mesh);
      }

      const pMat = new THREE.MeshBasicMaterial({
        color: '#f59e0b',
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, pMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.03;
      this.boardGroup.add(ring);
      this.powerRings[side] = ring;
    });
  }

  _initParticlesAndTrails() {
    this.particles = [];
    const pGeo = new THREE.BoxGeometry(0.12, 0.08, 0.12);
    for (let i = 0; i < 60; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#f3d5a5',
        transparent: true,
        opacity: 0,
      });
      const mesh = new THREE.Mesh(pGeo, mat);
      mesh.visible = false;
      this.boardGroup.add(mesh);
      this.particles.push({ mesh, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1 });
    }

    // Fast-shot comet/chalk trail dots
    this.trailDots = [];
    const tGeo = new THREE.CircleGeometry(BOARD.puckRadius * 0.56, 14);
    for (let i = 0; i < 80; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#f5efe4',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(tGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.boardGroup.add(mesh);
      this.trailDots.push({ mesh, life: 0, maxLife: 0.25 });
    }
    this._trailCursor = 0;
  }

  _initDebugGroup() {
    this.debugGroup = new THREE.Group();
    this.debugGroup.visible = false;
    this.boardGroup.add(this.debugGroup);

    // Gate clearance ruler line
    const lineMat = new THREE.LineBasicMaterial({ color: '#22c55e' });
    const gPts = [
      new THREE.Vector3(-BOARD.gateHalfWidth, 0.96, 0),
      new THREE.Vector3(BOARD.gateHalfWidth, 0.96, 0),
    ];
    this.debugGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(gPts), lineMat));

    // Velocity arrows for each puck
    this.velArrows = new Map();
    for (const p of this.sim.pucks) {
      const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(), 0.01, 0x38bdf8, 0.3, 0.22);
      this.debugGroup.add(arrow);
      this.velArrows.set(p.id, arrow);
    }
  }

  setDebugEnabled(enabled) {
    this.debugEnabled = Boolean(enabled);
    this.debugGroup.visible = this.debugEnabled;
  }

  setViewMode(mode) {
    this.viewMode = mode;
  }

  applyThemes(boardId, puckId, trailId) {
    this.boardTheme = getBoardTheme(boardId);
    this.puckTheme = getPuckTheme(puckId);
    this.trailTheme = getTrailTheme(trailId);

    const bm = this.boardTheme.materials;
    this.scene.background.set(bm.tableColor);
    this.scene.fog.color.set(bm.tableColor);
    this.hemiLight.color.set(bm.ambientTop);
    this.hemiLight.groundColor.set(bm.ambientBottom);
    this.keyLight.color.set(bm.keyLight);
    this.rimLight.color.set(bm.rimLight);

    if (this.deckMat.map) this.deckMat.map.dispose();
    this.deckMat.map = createBoardDeckTexture(this.boardTheme);
    this.deckMat.roughness = bm.deckRoughness;
    this.deckMat.metalness = bm.deckMetalness;
    this.deckMat.needsUpdate = true;

    if (this.frameMat.map) this.frameMat.map.dispose();
    this.frameMat.map = createFrameWoodTexture(this.boardTheme);
    this.frameMat.roughness = bm.frameRoughness;
    this.frameMat.needsUpdate = true;

    if (this.tableMat.map) this.tableMat.map.dispose();
    this.tableMat.map = createTableMatTexture(this.boardTheme);
    this.tableMat.needsUpdate = true;

    this.dividerMat.color.set(bm.dividerBase);
    this.gateCapMat.color.set(bm.gateCap);
    this.pegMat.color.set(bm.pegColor);
    this.cordMat1.color.set(bm.cordColor);
    this.cordMat1.emissive.set(bm.cordEmissive);
    this.cordMat2.color.set(bm.cordColor);
    this.cordMat2.emissive.set(bm.cordEmissive);

    // Pucks
    const pt = this.puckTheme;
    if (this.puckMatP1Top.map) this.puckMatP1Top.map.dispose();
    this.puckMatP1Top.map = createPuckCapTexture(pt.p1);
    this.puckMatP1Top.roughness = pt.p1.rough;
    this.puckMatP1Top.metalness = pt.p1.metal;
    this.puckMatP1Top.needsUpdate = true;
    this.puckMatP1Side.color.set(pt.p1.edge);
    this.puckMatP1Side.roughness = pt.p1.rough + 0.05;
    this.puckMatP1Side.metalness = pt.p1.metal;

    if (this.puckMatP2Top.map) this.puckMatP2Top.map.dispose();
    this.puckMatP2Top.map = createPuckCapTexture(pt.p2);
    this.puckMatP2Top.roughness = pt.p2.rough;
    this.puckMatP2Top.metalness = pt.p2.metal;
    this.puckMatP2Top.needsUpdate = true;
    this.puckMatP2Side.color.set(pt.p2.edge);
    this.puckMatP2Side.roughness = pt.p2.rough + 0.05;
    this.puckMatP2Side.metalness = pt.p2.metal;

    // Trail color
    for (const td of this.trailDots) {
      td.mesh.material.color.set(this.trailTheme.color);
    }
  }

  triggerShake(amount = 0.25) {
    this.shakeAmp = Math.min(0.65, Math.max(this.shakeAmp, amount));
  }

  triggerGateFlash(byP1) {
    this.gateFlash = 1.0;
    this.gateFlashColor.set(byP1 ? '#4ade80' : '#f59e0b');
  }

  spawnBurst(x, z, count = 8, colorHex = '#f5e1bd', speed = 4.5) {
    let spawned = 0;
    for (const pt of this.particles) {
      if (pt.life > 0) continue;
      const angle = Math.random() * Math.PI * 2;
      const sp = speed * (0.4 + Math.random() * 0.75);
      pt.mesh.position.set(x, 0.16 + Math.random() * 0.12, z);
      pt.mesh.material.color.set(colorHex);
      pt.mesh.material.opacity = 0.9;
      pt.mesh.visible = true;
      pt.vx = Math.cos(angle) * sp;
      pt.vz = Math.sin(angle) * sp;
      pt.vy = 2.0 + Math.random() * 2.5;
      pt.maxLife = 0.24 + Math.random() * 0.22;
      pt.life = pt.maxLife;
      spawned++;
      if (spawned >= count) break;
    }
  }

  /**
   * Projects screen pointer coordinates to the 3D board playing plane.
   */
  screenToBoard(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera({ x: ndcX, y: ndcY }, this.camera);
    const out = new THREE.Vector3();
    const hit = this.raycaster.ray.intersectPlane(this.boardPlane, out);
    if (!hit) return null;
    return { x: out.x, z: out.z };
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  updateAndRender(dt) {
    this._updateCamera(dt);
    this._syncPucks(dt);
    this._syncBands();
    this._syncAimPreviews();
    this._updateParticlesAndTrails(dt);
    this._updateDebugVectors();

    if (this.gateFlash > 0) {
      this.gateFlash = Math.max(0, this.gateFlash - dt * 2.8);
      this.gateFloorMat.color.copy(this.gateFlashColor);
      this.gateFloorMat.opacity = this.gateFlash * 0.42;
    } else {
      this.gateFloorMat.opacity = 0;
    }

    this.renderer.render(this.scene, this.camera);
  }

  _updateCamera(dt) {
    const aspect = this.camera.aspect || 1;
    // Scale distance cleanly so the entire board fits on portrait phones, iPads, and widescreens!
    const portraitBoost = aspect < 0.8 ? (0.8 / Math.max(0.45, aspect)) * 0.92 : 1.0;

    let wantPos = new THREE.Vector3(0, 21.5 * portraitBoost, 10.5 * portraitBoost);
    let wantTarget = new THREE.Vector3(0, 0, 0.25);
    let wantUp = new THREE.Vector3(0, 1, 0);

    if (this.viewMode === 'menu') {
      this.menuAngle += dt * 0.24;
      const swayX = Math.sin(this.menuAngle) * 5.2;
      const swayZ = 14.5 + Math.cos(this.menuAngle * 0.7) * 1.4;
      wantPos.set(swayX, 15.8 * portraitBoost, swayZ * portraitBoost);
      wantTarget.set(0, 0, -0.4);
    } else if (this.viewMode === 'shop') {
      this.menuAngle += dt * 0.36;
      wantPos.set(Math.sin(this.menuAngle) * 7.2, 12.2 * portraitBoost, 13.8 * portraitBoost);
      wantTarget.set(0, 0.1, 0.0);
    } else if (this.viewMode === 'local_split') {
      // Symmetrical overhead perspective so both players share identical zero-distortion aim!
      const hDist = aspect < 0.8 ? 25.5 * (0.68 / Math.max(0.44, aspect)) : 23.6;
      wantPos.set(0, hDist, 0.05);
      wantTarget.set(0, 0, 0);
      wantUp.set(0, 0, -1);
    } else if (this.viewMode === 'online_guest') {
      // Flip 180° so Guest ALWAYS plays from the bottom of their own screen
      wantPos.set(0, 21.8 * portraitBoost, -10.8 * portraitBoost);
      wantTarget.set(0, 0, -0.2);
    } else {
      // Solo / Online Host: crisp 3/4 tournament view framing both halves + elastic cords
      const baseY = aspect < 0.78 ? 25.2 * (0.68 / Math.max(0.45, aspect)) : 21.8;
      const baseZ = aspect < 0.78 ? 9.5 : 10.6;
      wantPos.set(0, baseY, baseZ);
      wantTarget.set(0, 0, 0.35);
    }

    const smooth = 1 - Math.pow(0.015, dt);
    this.camPos.lerp(wantPos, smooth);
    this.camTarget.lerp(wantTarget, smooth);
    this.camUp.lerp(wantUp, smooth).normalize();

    let sx = 0;
    let sy = 0;
    let sz = 0;
    if (this.shakeAmp > 0.005) {
      sx = (Math.random() - 0.5) * this.shakeAmp;
      sy = (Math.random() - 0.5) * this.shakeAmp * 0.5;
      sz = (Math.random() - 0.5) * this.shakeAmp;
      this.shakeAmp *= Math.pow(0.002, dt);
    } else {
      this.shakeAmp = 0;
    }

    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z + sz);
    this.camera.up.copy(this.camUp);
    this.camera.lookAt(this.camTarget);
  }

  _syncPucks(dt) {
    const showTrails = this.trailTheme.opacity > 0.01;
    for (const p of this.sim.pucks) {
      const grp = this.puckMeshes.get(p.id);
      const sh = this.puckShadows.get(p.id);
      if (!grp) continue;

      const grabbed = p.grabbedBy !== null;
      const liftY = grabbed ? 0.14 : 0;
      const targetY = BOARD.puckHeight * 0.5 + liftY;
      grp.position.set(p.x, grp.position.y + (targetY - grp.position.y) * Math.min(1, dt * 18), p.z);
      grp.rotation.y = p.angle;
      const sc = grabbed ? 1.07 : 1.0;
      grp.scale.set(sc, 1.0, sc);

      if (sh) {
        sh.position.set(p.x, 0.012, p.z);
        sh.scale.setScalar(grabbed ? 1.15 : 1.0);
        sh.material.opacity = grabbed ? 0.16 : 0.24;
      }

      if (showTrails && !grabbed) {
        const speed = Math.hypot(p.vx, p.vz);
        if (speed > 10.5 && Math.random() < Math.min(0.9, speed / 26)) {
          const td = this.trailDots[this._trailCursor];
          this._trailCursor = (this._trailCursor + 1) % this.trailDots.length;
          td.mesh.position.set(p.x, 0.03, p.z);
          td.mesh.scale.setScalar(0.65 + (speed / 34) * 0.55);
          td.mesh.visible = true;
          td.maxLife = 0.18 + (speed / 34) * 0.14;
          td.life = td.maxLife;
        }
      }
    }
  }

  _syncBands() {
    [1, 2].forEach((side) => {
      const band = this.sim.bands[side];
      const mesh = this.bandMeshes[side];
      const anchorZ = (side === 1 ? 1 : -1) * BOARD.bandZ;
      const halfW = BOARD.halfWidth;
      const segs = 22;
      const pts = [];

      const hasGrab = band.grabbedPuckId !== null;
      const puckBackOffset = (side === 1 ? 1 : -1) * (BOARD.puckRadius * 0.92);

      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const x = -halfW + t * halfW * 2;
        let z = anchorZ;
        let y = 0.27;

        if (hasGrab) {
          const px = band.pullX;
          const pz = band.pullZ + puckBackOffset;
          if (x <= px) {
            const f = (x - -halfW) / Math.max(0.15, px - -halfW);
            z = anchorZ + (pz - anchorZ) * f;
          } else {
            const f = (halfW - x) / Math.max(0.15, halfW - px);
            z = anchorZ + (pz - anchorZ) * f;
          }
          y = 0.26 + Math.abs(Math.sin(t * Math.PI)) * 0.06;
        } else if (band.twangAmp > 0.005) {
          const env = Math.sin(t * Math.PI);
          const localBias = Math.exp(-Math.pow((x - band.twangX) / 2.8, 2));
          z += Math.sin(band.twangPhase) * band.twangAmp * (0.45 + 0.55 * localBias) * env;
        }

        pts.push(new THREE.Vector3(x, y, z));
      }

      const curve = new THREE.CatmullRomCurve3(pts);
      const oldGeo = mesh.geometry;
      mesh.geometry = new THREE.TubeGeometry(curve, segs, hasGrab ? 0.068 - band.tension * 0.015 : 0.075, 8, false);
      oldGeo.dispose();

      // Subtle glowing tension cue on stretched elastic cord
      const mat = mesh.material;
      if (hasGrab) {
        mat.emissiveIntensity = 0.4 + band.tension * 1.1;
      } else {
        mat.emissiveIntensity = 0.15;
      }
    });
  }

  _syncAimPreviews() {
    // Clear all preview dots first
    [1, 2].forEach((s) => {
      for (const d of this.aimDots[s]) d.material.opacity = 0;
      this.powerRings[s].material.opacity = 0;
    });

    for (const g of this.sim.grabs.values()) {
      const puck = this.sim.getPuckById(g.puckId);
      if (!puck || !g.shotPreview) continue;
      const side = g.side;
      const ring = this.powerRings[side];
      const pow = g.shotPreview.power;
      const hitsGate = g.shotPreview.path.hitsGate;

      ring.position.set(puck.x, 0.032, puck.z);
      ring.scale.setScalar(0.95 + pow * 0.45);
      ring.material.color.set(hitsGate ? '#22c55e' : '#f59e0b');
      ring.material.opacity = 0.45 + pow * 0.4;

      const pts = g.shotPreview.path.points;
      const dots = this.aimDots[side];
      const dotColor = hitsGate ? '#4ade80' : '#fef08a';
      const step = Math.max(1, Math.floor(pts.length / dots.length));
      let di = 0;
      for (let i = 2; i < pts.length && di < dots.length; i += step) {
        const pt = pts[i];
        const dot = dots[di];
        dot.position.set(pt.x, 0.25, pt.z);
        dot.material.color.set(dotColor);
        const fade = 1 - di / dots.length;
        dot.material.opacity = fade * (0.45 + pow * 0.48);
        dot.scale.setScalar(0.75 + fade * 0.45);
        di++;
      }
    }
  }

  _updateParticlesAndTrails(dt) {
    for (const pt of this.particles) {
      if (pt.life <= 0) continue;
      pt.life -= dt;
      if (pt.life <= 0) {
        pt.mesh.visible = false;
        continue;
      }
      pt.vy -= 14 * dt;
      pt.mesh.position.x += pt.vx * dt;
      pt.mesh.position.y = Math.max(0.05, pt.mesh.position.y + pt.vy * dt);
      pt.mesh.position.z += pt.vz * dt;
      pt.mesh.rotation.x += dt * 9;
      pt.mesh.rotation.z += dt * 7;
      pt.mesh.material.opacity = (pt.life / pt.maxLife) * 0.9;
    }

    for (const td of this.trailDots) {
      if (td.life <= 0) continue;
      td.life -= dt;
      if (td.life <= 0) {
        td.mesh.visible = false;
        continue;
      }
      td.mesh.material.opacity = (td.life / td.maxLife) * this.trailTheme.opacity;
      td.mesh.scale.multiplyScalar(1 - dt * 1.4);
    }
  }

  _updateDebugVectors() {
    if (!this.debugEnabled) return;
    for (const p of this.sim.pucks) {
      const arrow = this.velArrows.get(p.id);
      if (!arrow) continue;
      const sp = Math.hypot(p.vx, p.vz);
      arrow.position.set(p.x, 0.45, p.z);
      if (sp > 0.3) {
        arrow.visible = true;
        arrow.setDirection(new THREE.Vector3(p.vx / sp, 0, p.vz / sp));
        arrow.setLength(Math.min(3.5, sp * 0.14), 0.28, 0.18);
      } else {
        arrow.visible = false;
      }
    }
  }
}
