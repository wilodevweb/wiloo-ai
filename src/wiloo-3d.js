(() => {
  "use strict";

  const VALID_MOODS = new Set([
    "neutral",
    "happy",
    "curious",
    "wink",
    "surprised",
    "love",
    "sleepy",
  ]);

  function createWilooController() {
    if (typeof window.THREE === "undefined") {
      return null;
    }

    const T = window.THREE;
    const calm =
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let rd;
    try {
      rd = new T.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "low-power",
      });
    } catch {
      return null;
    }

    rd.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    rd.outputEncoding = T.sRGBEncoding;
    rd.toneMapping = T.ACESFilmicToneMapping;
    rd.toneMappingExposure = 1.04;
    rd.domElement.className = "wiloo-canvas";
    rd.domElement.setAttribute("aria-label", "Wiloo, ton assistant IA 3D");

    const sc = new T.Scene();
    const cam = new T.PerspectiveCamera(32, 1, 0.1, 100);

    // Studio virtuel pour les reflets métalliques (adapté à une interface claire)
    const studio = new T.Scene();
    studio.background = new T.Color(0x2a3140);
    function panneau(c, w, h, x, y, z) {
      const p = new T.Mesh(
        new T.PlaneGeometry(w, h),
        new T.MeshBasicMaterial({ color: new T.Color(c), side: T.DoubleSide })
      );
      p.position.set(x, y, z);
      p.lookAt(0, 0, 0);
      studio.add(p);
    }
    panneau(0xffffff, 6, 3, -5, 5, 3);
    panneau(0xc9dbff, 2, 8, 7, 1, 1);
    panneau(0xffe1c2, 3, 3, -6, 0, -4);
    panneau(0xffffff, 10, 1, 0, 7, -3);
    panneau(0x8892a4, 14, 5, 0, -6, 2);
    panneau(0xe6eeff, 4, 4, 2, 2, 9);
    const pmrem = new T.PMREMGenerator(rd);
    sc.environment = pmrem.fromScene(studio, 0.03).texture;
    pmrem.dispose();

    function toile(n, dessin) {
      const c = document.createElement("canvas");
      c.width = c.height = n;
      dessin(c.getContext("2d"), n);
      return new T.CanvasTexture(c);
    }

    const brosse = toile(256, (g, n) => {
      g.fillStyle = "#c4c4c4";
      g.fillRect(0, 0, n, n);
      for (let i = 0; i < 2000; i++) {
        const v = (140 + Math.random() * 110) | 0;
        g.fillStyle = `rgba(${v},${v},${v},.3)`;
        g.fillRect(Math.random() * n, Math.random() * n, 12 + Math.random() * 50, 1);
      }
    });
    brosse.wrapS = brosse.wrapT = T.RepeatWrapping;

    // Matériaux équilibrés pour fond blanc/gris clair (#ffffff / #f4f5f6)
    const metal = new T.MeshStandardMaterial({
      color: 0xcbd2de,
      metalness: 0.92,
      roughness: 0.34,
      roughnessMap: brosse,
      envMapIntensity: 1.05,
    });
    const acier = new T.MeshStandardMaterial({
      color: 0x3b4252,
      metalness: 0.85,
      roughness: 0.34,
      envMapIntensity: 0.95,
    });
    const semelleMat = new T.MeshStandardMaterial({
      color: 0x24272b,
      metalness: 0.3,
      roughness: 0.72,
    });
    const verre = new T.MeshPhysicalMaterial({
      color: 0x070c16,
      metalness: 0.18,
      roughness: 0.06,
      clearcoat: 1,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.15,
    });
    const lum = (c) => new T.MeshBasicMaterial({ color: c, toneMapped: false });
    const cyan = lum(0x63f5ff);
    const rouge = lum(0xff4d72);
    const blanc = lum(0xffffff);
    const rose = lum(0xff6da3);

    function obj(geo, mat, parent, x = 0, y = 0, z = 0, ombre = true) {
      const m = new T.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = ombre;
      parent.add(m);
      return m;
    }
    const boule = (r, mat, p, x, y, z, ombre = true) =>
      obj(new T.SphereGeometry(r, 40, 28), mat, p, x, y, z, ombre);
    const tube = (a, b, h, mat, p, x, y, z, ombre = true) =>
      obj(new T.CylinderGeometry(a, b, h, 32), mat, p, x, y, z, ombre);
    const anneau = (r, e, mat, p, x, y, z, arc, ombre = true) =>
      obj(new T.TorusGeometry(r, e, 16, 64, arc), mat, p, x, y, z, ombre);

    const halo = toile(128, (g, n) => {
      const d = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      d.addColorStop(0, "rgba(255,255,255,.78)");
      d.addColorStop(0.5, "rgba(255,255,255,.22)");
      d.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = d;
      g.fillRect(0, 0, n, n);
    });
    function lueur(c, t, p, normalBlend = false) {
      const s = new T.Sprite(
        new T.SpriteMaterial({
          map: halo,
          color: c,
          transparent: true,
          blending: normalBlend ? T.NormalBlending : T.AdditiveBlending,
          depthWrite: false,
        })
      );
      s.scale.set(t, t, 1);
      p.add(s);
      return s;
    }

    const robot = new T.Group();
    const corps = new T.Group();
    const tete = new T.Group();
    sc.add(robot);
    robot.add(corps);
    corps.add(tete);

    // Tête
    boule(1, metal, tete);

    // Cadre de visière superellipse
    (function cadreVisiere() {
      const pts = [];
      const segs = 90;
      const r = 1.008;
      const maxPhi = 0.93;
      const maxTh = 0.525;
      const centerTh = Math.PI / 2 - 0.02;
      const n = 4;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / n) * maxPhi;
        const sy = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / n) * maxTh;
        const phi = Math.PI / 2 + sx;
        const th = centerTh + sy;
        pts.push(
          new T.Vector3(
            -r * Math.cos(phi) * Math.sin(th),
            r * Math.cos(th),
            r * Math.sin(phi) * Math.sin(th)
          )
        );
      }
      const curve = new T.CatmullRomCurve3(pts, true);
      obj(new T.TubeGeometry(curve, 90, 0.03, 12, true), acier, tete, 0, 0, 0, false);
    })();

    // Calotte de visière
    (function calotteVisiere() {
      const nx = 32;
      const ny = 22;
      const pos = [];
      const uv = [];
      const idx = [];
      const maxPhi = 0.93;
      const maxTh = 0.525;
      const centerTh = Math.PI / 2 - 0.02;
      const p = 4;
      const rBase = 1.012;
      const rBord = 0.996;
      for (let j = 0; j <= ny; j++) {
        const v = (j / ny) * 2 - 1;
        for (let i = 0; i <= nx; i++) {
          const u = (i / nx) * 2 - 1;
          const mag = Math.pow(Math.pow(Math.abs(u), p) + Math.pow(Math.abs(v), p), 1 / p);
          const scale = mag > 1 ? 1 / mag : 1;
          const su = u * scale;
          const sv = v * scale;
          const phi = Math.PI / 2 + su * maxPhi;
          const th = centerTh + sv * maxTh;
          const bord = Math.max(0, (Math.min(mag, 1) - 0.85) / 0.15);
          const r = rBase - (rBase - rBord) * bord * bord;
          pos.push(
            -r * Math.cos(phi) * Math.sin(th),
            r * Math.cos(th),
            r * Math.sin(phi) * Math.sin(th)
          );
          uv.push(i / nx, j / ny);
        }
      }
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const a = j * (nx + 1) + i;
          const b = a + 1;
          const c = a + (nx + 1);
          const d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      obj(geo, verre, tete, 0, 0, 0, false);
    })();

    // Antenne articulée (pivot à la base du crâne pour un rebond naturel)
    const antGrp = new T.Group();
    antGrp.position.set(0, 0.99, 0);
    tete.add(antGrp);
    tube(0.06, 0.11, 0.08, acier, antGrp, 0, 0, 0);
    tube(0.025, 0.04, 0.44, acier, antGrp, 0, 0.21, 0);
    const bip = boule(0.1, rouge, antGrp, 0, 0.46, 0, false);
    const bipL = lueur(0xff4d72, 0.56, bip, true);

    // Oreilles / écouteurs (groupes pour micro-mouvements expressifs)
    const oreilles = [-1, 1].map((s) => {
      const g = new T.Group();
      g.position.set(s * 1.02, 0, 0);
      tete.add(g);
      tube(0.3, 0.3, 0.24, acier, g, 0, 0, 0).rotation.z = Math.PI / 2;
      tube(0.22, 0.22, 0.3, metal, g, s * 0.03, 0, 0).rotation.z = Math.PI / 2;
      const ring = anneau(0.13, 0.024, cyan, g, s * 0.19, 0, 0, Math.PI * 2, false);
      ring.rotation.y = Math.PI / 2;
      return { g, ring, s };
    });

    // Cœur pour l'expression "Amour"
    const heartShape = new T.Shape();
    heartShape.moveTo(0, -0.08);
    heartShape.bezierCurveTo(0.11, -0.01, 0.13, 0.095, 0.058, 0.115);
    heartShape.bezierCurveTo(0.02, 0.125, 0, 0.09, 0, 0.072);
    heartShape.bezierCurveTo(0, 0.09, -0.02, 0.125, -0.058, 0.115);
    heartShape.bezierCurveTo(-0.13, 0.095, -0.11, -0.01, 0, -0.08);
    const heartGeo = new T.ExtrudeGeometry(heartShape, {
      depth: 0.026,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 3,
    });
    heartGeo.center();

    // Yeux multi-expressions
    const sleepMat = lum(0x4f9db8);
    const yeux = [-1, 1].map((s) => {
      const g = new T.Group();
      tete.add(g);
      const o = boule(1, cyan, g, 0, 0, 0, false);
      o.scale.set(0.11, 0.14, 0.032);
      const glint = boule(0.028, blanc, g, -0.035, 0.048, 0.032, false);
      glint.scale.set(1, 1, 0.35);
      const j = anneau(0.115, 0.026, cyan, g, 0, -0.025, 0.01, Math.PI, false);
      j.visible = false;
      // Yeux fermés paisibles en sommeil (arc doux courbé vers le bas)
      const sleepArc = anneau(0.105, 0.021, sleepMat, g, 0, 0.015, 0.012, Math.PI, false);
      sleepArc.rotation.z = Math.PI;
      sleepArc.visible = false;
      const hEye = obj(heartGeo, rose, g, 0, 0, 0.012, false);
      hEye.visible = false;
      const brow = obj(new T.BoxGeometry(0.18, 0.026, 0.02), cyan, g, 0, 0.21, 0.015, false);
      brow.visible = false;
      const glow = lueur(0x2fd8ff, 0.48, g, false);
      const blush = lueur(0xff5f94, 0.34, tete, false);
      blush.material.opacity = 0;
      return { g, o, glint, j, sleepArc, hEye, brow, glow, blush, s };
    });

    function surface(m, ax, ay, r = 1.026) {
      m.position
        .set(
          Math.sin(ax) * Math.cos(ay),
          Math.sin(ay),
          Math.cos(ax) * Math.cos(ay)
        )
        .multiplyScalar(r);
      m.lookAt(tete.localToWorld(m.position.clone().multiplyScalar(2)));
    }

    // Bouches multiples
    const boucheGrp = new T.Group();
    tete.add(boucheGrp);
    const mSmile = anneau(0.105, 0.019, cyan, boucheGrp, 0, 0, 0, Math.PI, false);
    mSmile.rotateZ(Math.PI);
    const mBig = anneau(0.135, 0.023, cyan, boucheGrp, 0, 0.02, 0, Math.PI, false);
    mBig.rotateZ(Math.PI);
    mBig.visible = false;
    const mOh = anneau(0.058, 0.019, cyan, boucheGrp, 0, -0.055, 0, Math.PI * 2, false);
    mOh.visible = false;
    const mFlat = obj(
      new T.CylinderGeometry(0.016, 0.016, 0.13, 14),
      cyan,
      boucheGrp,
      0,
      -0.05,
      0,
      false
    );
    mFlat.rotation.z = Math.PI / 2;
    mFlat.visible = false;
    tete.updateMatrixWorld();
    surface(boucheGrp, 0, -0.25, 1.022);

    // Cou
    tube(0.23, 0.26, 0.34, semelleMat, corps, 0, -1.08, 0);
    for (let i = 0; i < 3; i++) {
      anneau(0.3 - i * 0.02, 0.052, acier, corps, 0, -1.0 - i * 0.09, 0).rotation.x =
        Math.PI / 2;
    }

    // Corps ovale
    const torseY = -1.92;
    const rx = 0.64;
    const ry = 0.92;
    const rz = 0.6;
    const torse = boule(1, metal, corps, 0, torseY, 0);
    torse.scale.set(rx, ry, rz);

    // Cœur énergétique
    const coeurGrp = new T.Group();
    const cy = -1.72;
    const dy = cy - torseY;
    const cz = rz * Math.sqrt(1 - (dy / ry) * (dy / ry));
    const slopeY = dy / (ry * ry) / (cz / (rz * rz));
    coeurGrp.position.set(0, cy, cz - 0.015);
    coeurGrp.rotation.x = -Math.atan(slopeY);
    corps.add(coeurGrp);
    anneau(0.16, 0.03, acier, coeurGrp, 0, 0, 0);
    const coeur = boule(0.12, cyan, coeurGrp, 0, 0, -0.01, false);
    coeur.scale.z = 0.35;
    lueur(0x2fd8ff, 0.52, coeur, true);

    // Bras / mains flottantes articulées (style minimaliste fidèle au corps métallique)
    const bras = [-1, 1].map((s) => {
      const shoulder = new T.Group();
      shoulder.position.set(s * 0.86, -1.46, 0.06);
      corps.add(shoulder);

      const palm = new T.Group();
      shoulder.add(palm);

      // Avant-bras / moufle en capsule arrondie
      const pod = boule(1, metal, palm, 0, -0.22, 0);
      pod.scale.set(0.15, 0.34, 0.145);

      // Bague d'articulation supérieure
      const cuff = anneau(0.125, 0.024, acier, palm, 0, 0.02, 0, Math.PI * 2, true);
      cuff.rotation.x = Math.PI / 2;

      // Petit coussinet lumineux sur la face avant de la main (toujours visible)
      const pad = boule(0.068, cyan, palm, 0, -0.27, 0.132, false);
      pad.scale.set(0.85, 0.95, 0.42);
      const padGlow = lueur(0x2fd8ff, 0.24, pad, false);
      padGlow.material.opacity = 0.42;

      // Pouce discret sur le côté intérieur
      const thumb = boule(0.062, metal, palm, -s * 0.135, -0.14, 0.045);
      thumb.scale.set(0.82, 1.32, 0.82);
      thumb.rotation.z = s * 0.45;

      return { shoulder, palm, pad, padGlow, s };
    });

    // Ombre floue centrée juste en dessous du robot
    const shadowTex = toile(256, (g, n) => {
      const c = n / 2;
      const d = g.createRadialGradient(c, c, 0, c, c, c);
      d.addColorStop(0, "rgba(30, 41, 59, 0.34)");
      d.addColorStop(0.4, "rgba(30, 41, 59, 0.16)");
      d.addColorStop(0.72, "rgba(30, 41, 59, 0.04)");
      d.addColorStop(1, "rgba(30, 41, 59, 0)");
      g.fillStyle = d;
      g.fillRect(0, 0, n, n);
    });
    const solMat = new T.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.9,
    });
    const sol = obj(new T.PlaneGeometry(2.6, 2.0), solMat, sc, 0, -3.14, 0, false);
    sol.rotation.x = -Math.PI / 2;

    // Éclairage 3 points
    sc.add(new T.HemisphereLight(0xf3f7ff, 0x3b4252, 0.72));
    const cle = new T.DirectionalLight(0xffffff, 1.35);
    cle.position.set(-3, 6, 5);
    sc.add(cle);
    const contre = new T.DirectionalLight(0x7ca3ff, 0.95);
    contre.position.set(5, 2, -4);
    sc.add(contre);

    const clock = new T.Clock();
    const cCyan = new T.Color(0x63f5ff);
    const cCyanGlow = new T.Color(0x2fd8ff);
    const cRose = new T.Color(0xff6da3);
    const cRoseGlow = new T.Color(0xff5f94);
    const cSleep = new T.Color(0x4b99b8);
    const cAntRed = new T.Color(0xff4d72);
    const cAntCyan = new T.Color(0x63f5ff);

    let mx = 0;
    let my = 0;
    let x = 0;
    let y = 0;
    let mood = "sleepy";
    let burstMood = null;
    let burstUntil = -1;
    let burstStart = -1;
    let mode = "hero"; // "hero" | "mini"
    let offlineMode = false;
    let mountedEl = null;
    let running = false;

    // État dynamique pour des transitions fluides et inertie secondaire
    let lastHeadRX = 0;
    let lastHeadRY = 0;
    let lastRobotY = 0;
    let headRX = 0;
    let headRY = 0;
    let headRZ = 0;
    let headZ = 0;
    let robotRotY = 0;
    let robotRotZ = 0;
    let robotScaleX = 1;
    let robotScaleY = 1;
    let robotScaleZ = 1;
    let antRX = 0;
    let antRZ = 0;
    let antVRX = 0;
    let antVRZ = 0;
    let blinkNextAt = 2.4;
    let blinkState = 0;
    let doubleBlinkPending = false;
    let idleGestureAt = 6.5;
    let idleGestureKind = null;
    let idleGestureUntil = -1;
    const clickCycle = ["happy", "wink", "love", "curious", "surprised"];
    let clickIdx = 0;

    function damp(cur, target, speed, dt) {
      return cur + (target - cur) * (1 - Math.exp(-speed * dt));
    }

    function updateCamera() {
      if (!mountedEl) return;
      const rect = mountedEl.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      rd.setSize(w, h, false);
      rd.domElement.style.width = `${w}px`;
      rd.domElement.style.height = `${h}px`;
      cam.aspect = w / h;

      if (mode === "mini") {
        // Cadrage rapproché sur le visage dans le mini-avatar de l'en-tête
        cam.position.set(0, 0.16, 4.95);
        cam.lookAt(0, 0.08, 0);
        sol.visible = false;
      } else {
        cam.position.set(0, -0.25, 9.8 * Math.max(1, 0.85 / cam.aspect));
        cam.lookAt(0, -0.68, 0);
        sol.visible = true;
      }
      cam.updateProjectionMatrix();
    }

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => updateCamera())
        : null;

    function onPointerMove(e) {
      mx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      my = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    }
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    rd.domElement.addEventListener("click", (e) => {
      e.stopPropagation();
      const next = clickCycle[clickIdx % clickCycle.length];
      clickIdx += 1;
      triggerBurst(next, next === "happy" ? 1.85 : 1.55);
    });

    function triggerBurst(nextMood = "happy", durationSec = 1.6) {
      if (!VALID_MOODS.has(nextMood)) return;
      const now = clock.getElapsedTime();
      burstMood = nextMood;
      burstStart = now;
      burstUntil = now + durationSec;
    }

    function setMood(nextMood) {
      if (VALID_MOODS.has(nextMood)) {
        mood = nextMood;
      }
    }

    function setOffline(isOffline) {
      offlineMode = !!isOffline;
    }

    function mount(container, nextMode = "hero") {
      if (!container) return;
      if (mountedEl === container && mode === nextMode) return;
      if (resizeObserver && mountedEl) {
        resizeObserver.unobserve(mountedEl);
      }
      mountedEl = container;
      mode = nextMode;
      container.innerHTML = "";
      container.appendChild(rd.domElement);
      if (resizeObserver) resizeObserver.observe(container);
      updateCamera();
      startLoop();
    }

    function frame() {
      if (!running) return;
      const dt = Math.min(clock.getDelta() || 0.016, 0.05);
      const t = clock.getElapsedTime();
      const a = calm ? 0 : t;
      const inBurst = t < burstUntil && burstMood;

      // Micro-gestes spontanés en mode repos (neutral, mode hero)
      let idleMood = null;
      if (!inBurst && mood === "neutral" && mode === "hero" && !calm && !offlineMode) {
        if (t < idleGestureUntil && idleGestureKind) {
          idleMood = idleGestureKind;
        } else if (t > idleGestureAt) {
          const choices = ["wave", "peek", "curious_tilt"];
          idleGestureKind = choices[Math.floor(Math.random() * choices.length)];
          idleGestureUntil = t + (idleGestureKind === "wave" ? 1.7 : 2.1);
          idleGestureAt = t + 7.5 + Math.random() * 5.0;
          idleMood = idleGestureKind;
        }
      }

      const activeMood = inBurst
        ? burstMood
        : idleMood === "curious_tilt"
          ? "curious"
          : mood;

      const isHappy = activeMood === "happy";
      const isWaving = isHappy || idleMood === "wave";
      const isCurious = activeMood === "curious";
      const isWink = activeMood === "wink";
      const isSurprised = activeMood === "surprised";
      const isLove = activeMood === "love";
      const isSleepy = activeMood === "sleepy";

      // Suivi regard fluide (avec léger coup d'œil lors du micro-geste "peek")
      const peekOffset = idleMood === "peek" ? Math.sin((idleGestureUntil - t) * 2.2) * 0.55 : 0;
      x = damp(x, mx + peekOffset, 5.5, dt);
      y = damp(y, my, 5.5, dt);

      // Saut / rebond joyeux + squash & stretch
      const jumpLeft = inBurst && burstMood === "happy" ? burstUntil - t : 0;
      const jumpAge = inBurst ? t - burstStart : 99;
      let saut = 0;
      let targetSX = 1;
      let targetSY = 1;
      let targetSZ = 1;

      if (mode === "hero" && !calm) {
        if (jumpLeft > 0) {
          const wave = Math.sin(jumpAge * 7.2);
          saut = Math.abs(wave) * 0.3;
          const stretch = Math.abs(wave) * 0.065;
          targetSY = 1 + stretch;
          targetSX = targetSZ = 1 - stretch * 0.55;
        } else if (isSurprised && jumpAge < 0.55) {
          const pop = Math.sin(Math.min(1, jumpAge / 0.35) * Math.PI);
          saut = pop * 0.24;
          targetSY = 1 + pop * 0.09;
          targetSX = targetSZ = 1 - pop * 0.05;
        } else if (isLove) {
          const pulse = Math.sin(a * 5.2) * 0.025;
          targetSY = 1 + pulse;
          targetSX = targetSZ = 1 - pulse * 0.5;
        }
      }

      const levFreq = isSleepy ? 1.05 : isHappy ? 2.6 : 1.9;
      const levAmp = mode === "mini" ? 0.028 : isSleepy ? 0.048 : isSurprised ? 0.032 : 0.085;
      const nextRobotY = saut + Math.sin(a * levFreq) * levAmp;
      const bodyVelY = (nextRobotY - lastRobotY) / Math.max(dt, 0.008);
      lastRobotY = nextRobotY;
      robot.position.y = nextRobotY;

      // Ombre floue respirante : plus petite et douce quand le robot monte
      if (sol.visible) {
        const hFactor = Math.max(0.68, Math.min(1.08, 1 - nextRobotY * 0.42));
        sol.scale.set(hFactor, hFactor * 0.92, 1);
        solMat.opacity = Math.max(0.42, Math.min(0.95, 0.88 - nextRobotY * 0.45));
      }

      robotScaleX = damp(robotScaleX, targetSX, 12, dt);
      robotScaleY = damp(robotScaleY, targetSY, 12, dt);
      robotScaleZ = damp(robotScaleZ, targetSZ, 12, dt);
      robot.scale.set(robotScaleX, robotScaleY, robotScaleZ);

      const targetRobotRY = x * (isSleepy ? 0.06 : 0.16) + (isWaving ? Math.sin(a * 3.1) * 0.08 : 0);
      const targetRobotRZ =
        -x * 0.035 +
        (isLove ? Math.sin(a * 2.5) * 0.065 : 0) +
        (isWaving ? -0.055 + Math.sin(a * 3.1) * 0.035 : 0) +
        (isCurious ? -0.04 : 0);
      robotRotY = damp(robotRotY, targetRobotRY, 5.5, dt);
      robotRotZ = damp(robotRotZ, targetRobotRZ, 5.5, dt);
      robot.rotation.y = robotRotY;
      robot.rotation.z = robotRotZ;

      // Orientation fluide de la tête (avec légère anticipation / hochement)
      let tHeadRX = y * 0.22 + Math.sin(a * levFreq - 0.6) * 0.025;
      let tHeadRY = x * 0.42;
      let tHeadRZ = -x * 0.04;
      let tHeadZ = 0;

      if (isCurious) {
        tHeadRZ -= 0.2 + Math.sin(a * 1.9) * 0.04;
        tHeadRX -= 0.05;
        tHeadRY += 0.14;
      } else if (isWink) {
        tHeadRZ += 0.12;
        tHeadRX -= 0.03;
      } else if (isSurprised) {
        tHeadRX -= 0.16;
        tHeadZ = -0.09;
      } else if (isLove) {
        tHeadRZ += Math.sin(a * 2.5) * 0.09;
        tHeadRX -= 0.06;
      } else if (isHappy) {
        tHeadRX += Math.sin(a * 5.2) * 0.045 - 0.04;
        tHeadRZ += Math.sin(a * 3.1) * 0.06;
      } else if (isSleepy) {
        tHeadRX += 0.18 + Math.sin(a * 1.05) * 0.055;
        tHeadRY *= 0.38;
        tHeadRZ += 0.055 + Math.sin(a * 0.7) * 0.03;
      }

      const headSpeed = isSurprised ? 14 : isSleepy ? 3.5 : 8.5;
      headRX = damp(headRX, tHeadRX, headSpeed, dt);
      headRY = damp(headRY, tHeadRY, headSpeed, dt);
      headRZ = damp(headRZ, tHeadRZ, headSpeed, dt);
      headZ = damp(headZ, tHeadZ, headSpeed, dt);
      tete.rotation.set(headRX, headRY, headRZ);
      tete.position.set(0, Math.sin(a * levFreq + 0.5) * 0.022, headZ);

      // Physique ressort pour l'antenne (inertie secondaire)
      const headVelRX = (headRX - lastHeadRX) / Math.max(dt, 0.008);
      const headVelRY = (headRY - lastHeadRY) / Math.max(dt, 0.008);
      lastHeadRX = headRX;
      lastHeadRY = headRY;
      const targetAntRX = calm ? 0 : Math.max(-0.35, Math.min(0.35, -headVelRX * 0.16 + bodyVelY * 0.09));
      const targetAntRZ = calm ? 0 : Math.max(-0.35, Math.min(0.35, headVelRY * 0.14 - headRZ * 0.35));
      antVRX += (targetAntRX - antRX) * 65 * dt;
      antVRZ += (targetAntRZ - antRZ) * 65 * dt;
      antVRX *= Math.exp(-6.5 * dt);
      antVRZ *= Math.exp(-6.5 * dt);
      antRX += antVRX * dt;
      antRZ += antVRZ * dt;
      antGrp.rotation.set(antRX, 0, antRZ);

      // Micro-frétillement des oreilles selon l'émotion
      for (const ear of oreilles) {
        const wig = calm
          ? 0
          : isHappy
            ? Math.sin(a * 9 + ear.s) * 0.045
            : isSurprised
              ? 0.06
              : isCurious && ear.s > 0
                ? 0.04 + Math.sin(a * 3.4) * 0.025
                : 0;
        ear.g.position.x = damp(ear.g.position.x, ear.s * (1.02 + Math.max(0, wig)), 10, dt);
        ear.g.rotation.z = damp(ear.g.rotation.z, ear.s * wig * 1.4, 10, dt);
      }

      // Couleurs LED / cœur / antenne
      const targetLed = isLove ? cRose : isSleepy ? cSleep : cCyan;
      const targetGlow = isLove ? cRoseGlow : isSleepy ? cSleep : cCyanGlow;
      coeur.material.color.lerp(targetLed, 0.12);
      coeur.children[0].material.color.lerp(targetGlow, 0.12);
      coeur.children[0].material.opacity = isSleepy
        ? 0.28
        : isLove || isHappy
          ? 0.72 + 0.15 * Math.sin(a * 6)
          : 0.6;

      // Gestes expressifs des mains flottantes
      // Convention Three.js : bout de la main en (0, -1, 0).
      // Après rotation Z : direction = (sin rz, -cos rz, 0).
      //   - Vers le bas-extérieur : rz = +s * 0.25
      //   - Vers le haut-extérieur : rz = +s * 2.45
      //   - Vers le haut-intérieur : rz = -s * 2.55
      for (const arm of bras) {
        const s = arm.s; // -1 = gauche de l'écran, +1 = droite de l'écran
        const breath = Math.sin(a * levFreq - 0.8 + s * 0.5) * 0.055;
        let tx = s * 0.84;
        let ty = -1.5 + breath;
        let tz = 0.08;
        let rx = Math.sin(a * levFreq * 0.5) * 0.06 - 0.08;
        let ry = 0;
        let rz = s * (0.22 + Math.sin(a * levFreq) * 0.045);
        let handScale = mode === "mini" ? 0.55 : 1;

        if (isWaving) {
          if (s > 0) {
            // Bras droit franchement levé vers le haut qui salue
            tx = 1.06;
            ty = -1.16 + Math.sin(a * 3.8) * 0.04;
            tz = 0.28;
            rx = -0.18;
            ry = 0.0;
            rz = 2.66 + (calm ? 0.08 : Math.sin(a * 9.5) * 0.26);
          } else {
            // Bras gauche qui équilibre joyeusement vers l'extérieur-bas
            tx = -0.9;
            ty = -1.44 + breath;
            tz = 0.14;
            rx = -0.16;
            rz = -0.48 + Math.sin(a * 6.0) * 0.08;
          }
        } else if (isCurious) {
          if (s > 0) {
            // Main droite levée vers l'intérieur près du menton (pose de réflexion)
            tx = 0.58;
            ty = -1.42 + Math.sin(a * 1.9) * 0.03;
            tz = 0.58;
            rx = -0.25;
            ry = -0.2;
            rz = -2.62 + Math.sin(a * 2.2) * 0.06;
          } else {
            // Main gauche légèrement ouverte
            tx = -0.88;
            ty = -1.5 + breath;
            tz = 0.14;
            rx = -0.14;
            rz = -0.34;
          }
        } else if (isLove) {
          // Deux mains ramenées vers l'intérieur près du cœur avec battement doux
          const hug = Math.sin(a * 5.2) * 0.035;
          tx = s * (0.64 - hug * 0.4);
          ty = -1.86 + hug;
          tz = 0.54;
          rx = -0.15;
          ry = -s * 0.22;
          rz = -s * (2.52 + hug * 1.2);
        } else if (isSurprised) {
          // Deux mains jetées vers le haut-extérieur en sursaut
          tx = s * 1.06;
          ty = -1.28 + Math.sin(a * 9.0) * 0.025;
          tz = 0.26;
          rx = -0.18;
          rz = s * 2.32;
        } else if (isWink) {
          if (s > 0) {
            // Petit geste "cool / salut" complice levé vers l'oreille
            tx = 1.04;
            ty = -1.24 + Math.sin(a * 3.0) * 0.03;
            tz = 0.3;
            rx = -0.2;
            rz = 2.48 + (calm ? 0 : Math.sin(a * 6.5) * 0.12);
          } else {
            tx = -0.84;
            ty = -1.52 + breath;
            rz = -0.18;
          }
        } else if (isSleepy) {
          // Bras bas et relâchés
          tx = s * 0.8;
          ty = -1.64 + breath * 0.6;
          tz = 0.02;
          rx = 0.08;
          rz = s * 0.08;
        }

        const armSpeed = isSurprised ? 14 : isWaving ? 11 : isSleepy ? 3.5 : 8;
        arm.shoulder.position.x = damp(arm.shoulder.position.x, tx, armSpeed, dt);
        arm.shoulder.position.y = damp(arm.shoulder.position.y, ty, armSpeed, dt);
        arm.shoulder.position.z = damp(arm.shoulder.position.z, tz, armSpeed, dt);
        arm.shoulder.rotation.x = damp(arm.shoulder.rotation.x, rx, armSpeed, dt);
        arm.shoulder.rotation.y = damp(arm.shoulder.rotation.y, ry, armSpeed, dt);
        arm.shoulder.rotation.z = damp(arm.shoulder.rotation.z, rz, armSpeed, dt);
        arm.shoulder.scale.setScalar(damp(arm.shoulder.scale.x, handScale, 10, dt));

        arm.pad.material.color.lerp(targetLed, 0.12);
        arm.padGlow.material.color.lerp(targetGlow, 0.12);
        arm.padGlow.material.opacity = isSleepy ? 0.18 : isLove || isWaving ? 0.62 : 0.38;
      }

      const targetAnt = offlineMode
        ? cAntRed
        : isLove
          ? cRose
          : isSurprised || isCurious
            ? cAntCyan
            : isSleepy
              ? cSleep
              : cAntRed;
      bip.material.color.lerp(targetAnt, 0.12);
      bipL.material.color.lerp(targetAnt, 0.12);

      // Clignement organique (intervalles variés + double clignement occasionnel)
      if (!calm) {
        if (t >= blinkNextAt) {
          blinkState = 1;
          if (doubleBlinkPending) {
            doubleBlinkPending = false;
            blinkNextAt = t + (isSleepy ? 2.4 : 3.2 + Math.random() * 2.8);
          } else if (Math.random() < 0.22 && !isSleepy) {
            doubleBlinkPending = true;
            blinkNextAt = t + 0.28;
          } else {
            blinkNextAt = t + (isSleepy ? 2.1 + Math.random() * 1.1 : 2.8 + Math.random() * 3.0);
          }
        }
        blinkState = Math.max(0, blinkState - dt * 6.5);
      } else {
        blinkState = 0;
      }
      const clin = blinkState > 0.25 ? 0.12 : 1;

      tete.updateMatrixWorld();
      for (const e of yeux) {
        const eyeY = isSurprised ? 0.05 : isSleepy ? -0.03 : 0.02;
        const eyeAx = e.s * (isSurprised ? 0.34 : 0.33) + x * (isSleepy ? 0.05 : 0.11);
        const eyeAy = eyeY - y * (isSleepy ? 0.04 : 0.09);
        surface(e.g, eyeAx, eyeAy, 1.024);

        surface(e.blush, e.s * 0.44 + x * 0.09, -0.16 - y * 0.06, 1.024);
        const blushTarget = isLove ? 0.72 : isHappy ? 0.4 : isWink && e.s > 0 ? 0.42 : 0;
        e.blush.material.opacity += (blushTarget - e.blush.material.opacity) * 0.12;

        const showArc = isHappy || (isWink && e.s > 0);
        const showHeart = isLove;
        const showSleep = isSleepy;
        const showOpen = !showArc && !showHeart && !showSleep;

        e.o.visible = showOpen;
        e.j.visible = showArc;
        e.sleepArc.visible = showSleep;
        e.hEye.visible = showHeart;
        e.brow.visible = isCurious;

        if (showOpen) {
          let sx = 0.11;
          let sy = 0.14;
          if (isSurprised) {
            sx = 0.135;
            sy = 0.17;
          } else if (isCurious) {
            sx = e.s > 0 ? 0.125 : 0.095;
            sy = e.s > 0 ? 0.16 : 0.115;
          }
          e.o.scale.set(sx, sy * clin, 0.032);
          e.glint.visible = clin > 0.5;
          e.glint.position.set(isSurprised ? -0.04 : -0.035, isSurprised ? 0.06 : 0.048, 0.034);
          e.glint.scale.setScalar(isSurprised ? 1.25 : 1);
          e.glint.scale.z = 0.35;
        } else {
          e.glint.visible = false;
        }

        if (showSleep) {
          // Légère respiration des paupières fermées
          const sBreath = 1 + Math.sin(a * 1.1) * 0.05;
          e.sleepArc.scale.set(sBreath, 0.85, 1);
          e.sleepArc.position.y = 0.015 + Math.sin(a * 1.1) * 0.008;
        }
        if (showHeart) {
          const hs = 1.08 + Math.sin(a * 6) * 0.09;
          e.hEye.scale.set(hs, hs, 1);
        }
        if (isCurious) {
          e.brow.position.y = e.s > 0 ? 0.22 : 0.165;
          e.brow.rotation.z = e.s > 0 ? -0.18 : 0.12;
        }

        e.glow.material.color.lerp(targetGlow, 0.1);
        e.glow.material.opacity = isSleepy ? 0.16 : isLove ? 0.62 : 0.48;
      }

      surface(boucheGrp, isWink ? 0.02 : 0, isSurprised ? -0.26 : -0.25, 1.022);
      boucheGrp.rotation.z +=
        ((isWink ? 0.14 : isCurious ? -0.06 : 0) - boucheGrp.rotation.z) * 0.2;
      mSmile.visible = !isHappy && !isSurprised && !isCurious && !isSleepy && !isLove;
      mBig.visible = isHappy || isLove;
      mOh.visible = isSurprised || isCurious;
      mFlat.visible = isSleepy;
      if (isSurprised) mOh.scale.set(1.25, 1.35, 1);
      else if (isCurious) mOh.scale.set(0.75, 0.75, 1);
      if (isLove) mBig.scale.set(0.95, 0.95, 1);
      else if (isHappy) mBig.scale.set(1.08, 1.08, 1);

      bipL.material.opacity = offlineMode
        ? 0.55
        : (isSurprised ? 0.6 : 0.35) + Math.sin(a * (isSurprised || isCurious ? 7 : isSleepy ? 1.5 : 3.8)) * 0.3;

      rd.render(sc, cam);
    }

    function startLoop() {
      if (running || document.hidden) return;
      running = true;
      rd.setAnimationLoop(frame);
    }

    function stopLoop() {
      running = false;
      rd.setAnimationLoop(null);
    }

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stopLoop();
      else if (mountedEl) startLoop();
    });

    return {
      mount,
      setMood,
      setOffline,
      triggerBurst,
      updateCamera,
    };
  }

  let singleton = null;
  window.Wiloo3D = {
    get() {
      if (!singleton) singleton = createWilooController();
      return singleton;
    },
  };
})();
