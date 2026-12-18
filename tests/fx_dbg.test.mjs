export default async function ({ open, log }) {
  const page = await open('cam=0,1.7,311,0,-6&noai');
  const r = await page.evaluate(async () => {
    const g = window.__game; const { buildLookdev } = await import('/src/fx/Lookdev.js'); buildLookdev(g);
    const gl = g.renderer.getContext();
    const meas = () => { window.__step(1, 1/60, true); const c = g.renderer.domElement; const px = new Uint8Array(4*16);
      gl.readPixels(Math.floor(c.width*0.55), Math.floor(c.height*0.55), 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, px); let s=0; for (let i=0;i<px.length;i+=4) s+=px[i]+px[i+1]+px[i+2]; return s/16/3; };
    const out = {};
    out.base = meas();
    g.lighting.sun.castShadow = false; g.scene.traverse(o=>{ if(o.material) o.material.needsUpdate = true; });
    out.noShadow = meas();
    g.lighting.sun.intensity = 0; out.noSun = meas();
    g.lighting.sun.intensity = 9; g.scene.environmentIntensity = 0; out.noEnv = meas();
    return out;
  });
  log(JSON.stringify(r));
}
