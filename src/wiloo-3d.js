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
    rd.shadowMap.enabled = true;
    rd.shadowMap.type = T.PCFSoftShadowMap;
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

    // Oreilles / écouteurs
    for (const s of [-1, 1]) {
      tube(0.3, 0.3, 0.24, acier, tete, s * 1.02, 0, 0).rotation.z = Math.PI / 2;
      tube(0.22, 0.22, 0.3, metal, tete, s * 1.05, 0, 0).rotation.z = Math.PI / 2;
      anneau(0.13, 0.024, cyan, tete, s * 1.21, 0, 0, Math.PI * 2, false).rotation.y =
        Math.PI / 2;
    }

    // Antenne
    tube(0.06, 0.11, 0.08, acier, tete, 0, 0.99, 0);
    tube(0.025, 0.04, 0.44, acier, tete, 0, 1.2, 0);
    const bip = boule(0.1, rouge, tete, 0, 1.45, 0, false);
    const bipL = lueur(0xff4d72, 0.56, bip, true);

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
    const yeux = [-1, 1].map((s) => {
      const g = new T.Group();
      tete.add(g);
      const o = boule(1, cyan, g, 0, 0, 0, false);
      o.scale.set(0.11, 0.14, 0.032);
      const glint = boule(0.028, blanc, g, -0.035, 0.048, 0.032, false);
      glint.scale.set(1, 1, 0.35);
      const j = anneau(0.115, 0.026, cyan, g, 0, -0.025, 0.01, Math.PI, false);
      j.visible = false;
      const hEye = obj(heartGeo, rose, g, 0, 0, 0.012, false);
      hEye.visible = false;
      const lid = obj(new T.BoxGeometry(0.28, 0.16, 0.06), verre, g, 0, 0.11, 0.02, false);
      lid.visible = false;
      const brow = obj(new T.BoxGeometry(0.18, 0.026, 0.02), cyan, g, 0, 0.21, 0.015, false);
      brow.visible = false;
      const glow = lueur(0x2fd8ff, 0.48, g, false);
      const blush = lueur(0xff5f94, 0.34, tete, false);
      blush.material.opacity = 0;
      return { g, o, glint, j, hEye, lid, brow, glow, blush, s };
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

    // Ombre flottante douce pour fond clair
    const sol = obj(
      new T.PlaneGeometry(30, 30),
      new T.ShadowMaterial({ opacity: 0.2 }),
      sc,
      0,
      -3.18,
      0,
      false
    );
    sol.rotation.x = -Math.PI / 2;
    sol.receiveShadow = true;

    // Éclairage 3 points
    sc.add(new T.HemisphereLight(0xf3f7ff, 0x3b4252, 0.72));
    const cle = new T.DirectionalLight(0xffffff, 1.35);
    cle.position.set(-3, 6, 5);
    cle.castShadow = true;
    cle.shadow.mapSize.set(512, 512);
    cle.shadow.radius = 4;
    cle.shadow.bias = -0.0006;
    cle.shadow.camera.left = -3.2;
    cle.shadow.camera.right = 3.2;
    cle.shadow.camera.top = 3.2;
    cle.shadow.camera.bottom = -3.2;
    cle.shadow.camera.near = 1;
    cle.shadow.camera.far = 16;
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
    let mode = "hero"; // "hero" | "mini"
    let offlineMode = false;
    let mountedEl = null;
    let running = false;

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
        cam.position.set(0, -0.25, 9.6 * Math.max(1, 0.85 / cam.aspect));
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
      triggerBurst("happy", 1.35);
    });

    function triggerBurst(nextMood = "happy", durationSec = 1.4) {
      if (!VALID_MOODS.has(nextMood)) return;
      burstMood = nextMood;
      burstUntil = clock.getElapsedTime() + durationSec;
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
      const t = clock.getElapsedTime();
      const a = calm ? 0 : t;
      const inBurst = t < burstUntil && burstMood;
      const activeMood = inBurst ? burstMood : mood;

      const isHappy = activeMood === "happy";
      const isCurious = activeMood === "curious";
      const isWink = activeMood === "wink";
      const isSurprised = activeMood === "surprised";
      const isLove = activeMood === "love";
      const isSleepy = activeMood === "sleepy";

      x += (mx - x) * 0.08;
      y += (my - y) * 0.08;

      const jumpPhase = inBurst && burstMood === "happy" ? burstUntil - t : 0;
      const saut =
        mode === "hero" && jumpPhase > 0 && !calm
          ? Math.abs(Math.sin(jumpPhase * 7)) * 0.34
          : 0;
      const levFreq = isSleepy ? 1.1 : isHappy ? 2.8 : 2.0;
      const levAmp = mode === "mini" ? 0.03 : isSleepy ? 0.05 : isSurprised ? 0.03 : 0.085;
      robot.position.y = saut + Math.sin(a * levFreq) * levAmp;
      robot.rotation.y = x * (isSleepy ? 0.06 : 0.14);
      robot.rotation.z = -x * 0.03 + (isLove ? Math.sin(a * 2.2) * 0.05 : 0);

      let headRX = y * 0.22;
      let headRY = x * 0.42;
      let headRZ = -x * 0.04;
      let headZ = 0;
      if (isCurious) {
        headRZ -= 0.16;
        headRX -= 0.05;
      } else if (isWink) {
        headRZ += 0.09;
      } else if (isSurprised) {
        headRX -= 0.14;
        headZ = -0.07;
      } else if (isLove) {
        headRZ += Math.sin(a * 2.4) * 0.07;
        headRX -= 0.04;
      } else if (isSleepy) {
        headRX += 0.16 + Math.sin(a * 1.1) * 0.04;
        headRY *= 0.42;
        headRZ += 0.04;
      }
      tete.rotation.set(headRX, headRY, headRZ);
      tete.position.set(0, Math.sin(a * levFreq + 0.5) * 0.02, headZ);

      const targetLed = isLove ? cRose : isSleepy ? cSleep : cCyan;
      const targetGlow = isLove ? cRoseGlow : isSleepy ? cSleep : cCyanGlow;
      coeur.material.color.lerp(targetLed, 0.12);
      coeur.children[0].material.color.lerp(targetGlow, 0.12);
      coeur.children[0].material.opacity = isSleepy
        ? 0.28
        : isLove || isHappy
          ? 0.72 + 0.15 * Math.sin(a * 6)
          : 0.6;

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

      const clinPeriod = isSleepy ? 2.6 : 4.0;
      const clin = a % clinPeriod > clinPeriod - 0.16 ? 0.12 : 1;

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
        const showOpen = !showArc && !showHeart;

        e.o.visible = showOpen;
        e.j.visible = showArc;
        e.hEye.visible = showHeart;
        e.lid.visible = isSleepy;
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
          } else if (isSleepy) {
            sx = 0.11;
            sy = 0.095;
          }
          e.o.scale.set(sx, sy * clin, 0.032);
          e.glint.visible = clin > 0.5 && !isSleepy;
          e.glint.position.set(isSurprised ? -0.04 : -0.035, isSurprised ? 0.06 : 0.048, 0.034);
          e.glint.scale.setScalar(isSurprised ? 1.25 : 1);
          e.glint.scale.z = 0.35;
        } else {
          e.glint.visible = false;
        }

        if (showHeart) {
          const hs = 1.08 + Math.sin(a * 6) * 0.09;
          e.hEye.scale.set(hs, hs, 1);
        }
        if (isCurious) {
          e.brow.position.y = e.s > 0 ? 0.22 : 0.165;
          e.brow.rotation.z = e.s > 0 ? -0.18 : 0.12;
        }
        if (isSleepy) {
          e.lid.position.y = 0.085 + Math.sin(a * 1.1) * 0.015;
        }

        e.glow.material.color.lerp(targetGlow, 0.1);
        e.glow.material.opacity = isSleepy ? 0.24 : isLove ? 0.62 : 0.48;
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
