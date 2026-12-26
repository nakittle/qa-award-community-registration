/**
 * น้องสำเภา 3D บนหน้าเว็บ · สร้างเป็น chatbot/mascot/samphao-3d.js ด้วย npm run mascot ใน chatbot/cloudflare
 * window.QaMascot3D(canvas, ที่อยู่ไฟล์ glb) → Promise<{ wave(), talk(true|false), size(px), pause(true|false), look(x, y) }>
 */
import {
  AmbientLight, AnimationMixer, DirectionalLight, Group, HemisphereLight, LoopOnce, LoopRepeat, MathUtils, MeshLambertMaterial, PerspectiveCamera, Scene, SRGBColorSpace, Timer, WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const REST = 5; // วินาที · ขยับเองไม่เกินนี้แล้วหยุดพัก (WCAG 2.2.2) จนกว่าผู้ใช้จะขยับเมาส์ เปิดแชต หรือได้คำตอบ

async function start(canvas, url, { still = false } = {}) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const gltf = await new GLTFLoader().loadAsync(url);
  const scene = new Scene(), pivot = new Group(), camera = new PerspectiveCamera(24, 1, 0.1, 50);
  camera.position.set(0, 1.95, 10.6);
  camera.lookAt(0, 1.88, 0);
  const sun = new DirectionalLight(0xfff1d6, 1.35), rim = new DirectionalLight(0xbfd4ff, 0.7);
  sun.position.set(-3, 5, 7);
  rim.position.set(4, 3, -4);
  scene.add(new AmbientLight(0xffffff, 1.75), new HemisphereLight(0xffffff, 0xc9b28a, 0.6), sun, rim, pivot);
  pivot.add(gltf.scene);
  // แสงเงาอยู่ในภาพแล้ว ใช้วัสดุด้านเพื่อไม่ให้แสงสะท้อนทำให้สีซีด
  const matte = new Map();
  gltf.scene.traverse((o) => {
    if (!o.material) return;
    o.frustumCulled = false;
    const { map, alphaTest, side, color, emissive, vertexColors } = o.material;
    if (!matte.has(o.material)) matte.set(o.material, new MeshLambertMaterial({ map, alphaTest, side, color, emissive, vertexColors, alphaToCoverage: alphaTest > 0 }));
    o.material = matte.get(o.material);
  });

  const mixer = new AnimationMixer(gltf.scene), clip = Object.fromEntries(gltf.animations.map((a) => [a.name, mixer.clipAction(a)]));
  const mouth = gltf.scene.getObjectByName('mouth');
  const once = (a) => { a.reset().setLoop(LoopOnce, 1); a.play(); };
  let talking = false, open = 0, paused = false, frame = 0, nextBlink = 2, clock = 0, until = REST, tx = 0, ty = 0;
  const timer = new Timer();
  const draw = () => renderer.render(scene, camera);
  function tick(now) {
    frame = 0;
    if (paused || document.hidden) return;
    timer.update(now);
    const dt = Math.min(timer.getDelta(), 0.1);
    clock += dt;
    if (clock > nextBlink) { once(clip.blink); nextBlink = clock + 2.5 + Math.random() * 3; }
    mixer.update(dt);
    if (mouth) { open = MathUtils.damp(open, talking ? 1 : 0, 12, dt); mouth.morphTargetInfluences[0] *= open; }
    pivot.rotation.y = MathUtils.damp(pivot.rotation.y, tx, 4, dt);
    pivot.rotation.x = MathUtils.damp(pivot.rotation.x, ty, 4, dt);
    draw();
    if (clock < until || talking || open > 0.01) frame = requestAnimationFrame(tick);
  }
  const run = () => { until = clock + REST; if (!still && !frame && !paused) { timer.update(performance.now()); frame = requestAnimationFrame(tick); } };
  const api = {
    wave() { if (!still) { once(clip.wave); run(); } },
    talk(on) { talking = !!on && !still; if (talking) clip.talk.reset().setLoop(LoopRepeat, Infinity).play(); run(); },
    size(px) { if (px !== canvas.width / renderer.getPixelRatio()) { renderer.setSize(px, px, false); draw(); } },
    pause(on) { paused = on; run(); },
    /** หันตามเมาส์ x, y = -1 ถึง 1 */
    look(x, y) { tx = MathUtils.clamp(x, -1, 1) * 0.38; ty = MathUtils.clamp(y, -1, 1) * 0.10; run(); },
    debug: { pivot, mixer, clip, mouth, draw, gltf },
  };
  if (!still) clip.idle.play();
  document.addEventListener('visibilitychange', run);
  api.size(canvas.clientWidth || 120);
  run();
  return api;
}
window.QaMascot3D = start;
