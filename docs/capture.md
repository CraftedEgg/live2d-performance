# How the demo was recorded

The demo in the README is a screen recording of **Open-LLM-VTuber**, unmodified, with the
compiled library attached from the outside. Nothing in OLV's source or bundle was edited;
the only changes are a hidden sidebar (for the crop) and a hidden toast container.

## What you need

- OLV running locally on `http://localhost:12393` (`uv run run_server.py`)
- Node.js 22+, Chrome, `ffmpeg`

## Steps

1. **Switch the session to the model you want to film.** OLV's own `switch-config` message does
   it. Open a CDP session, install a socket hook before the app creates its WebSocket, then
   reload and send:

   ```js
   // Page.addScriptToEvaluateOnNewDocument
   (() => {
     const Orig = window.WebSocket;
     window.__sockets = [];
     function Wrapped(...args) { const s = new Orig(...args); window.__sockets.push(s); return s; }
     Wrapped.prototype = Orig.prototype;
     window.WebSocket = Wrapped;
   })();

   // after reload
   const s = window.__sockets.find((x) => x.readyState === 1);
   s.send(JSON.stringify({ type: 'switch-config', file: 'my-demo-character.yaml' }));
   ```

   `my-demo-character.yaml` is a copy of any file in `characters/` with `live2d_model_name`
   pointing at the model you want. (The demo used OLV's own default model, `mao_pro`.)

2. **Serve `dist/` over HTTP** so the page can `import()` it (a `file://` import is blocked):
   ```bash
   npx http-server . -p 8765 --cors
   ```

3. **Attach the stage from DevTools / CDP:**
   ```js
   const lib = await import('http://127.0.0.1:8765/dist/index.js');
   const core = window.getLive2DManager().getModel(0).getModel();
   const stage = new lib.PerformanceStage({ apply: lib.createCubismWebSink(core) });
   const perf = new lib.CompanionPerformance({ cache: new lib.PerformanceCache(), send: (m) => stage.play(m), repeatPolicy: 'off' });
   perf.loadSeeds(await (await fetch('http://127.0.0.1:8765/assets/seeds.json')).text());
   const orig = core.update.bind(core);
   core.update = function () { stage.update(performance.now()); return orig(); };
   ```

4. **Trigger a few performances** and capture frames with `Page.captureScreenshot`
   (crop to the model, `format: 'jpeg'`, `optimizeForSpeed: true`; headless SwiftShader
   gave ~8.7 fps, which is a capture limit, not a library limit):

   ```js
   await perf.perform('reluctant_glance', { line: null });   // 0 tokens: seed replay
   ```

5. **Assemble:** ffmpeg at the measured frame rate, then burn the captions (the recording
   has the segment labels baked in so the before/after split is visible without sound):
   ```bash
   ffmpeg -framerate 8.651 -i l-%04d.png -c:v libx264 -crf 19 -pix_fmt yuv420p demo.mp4
   ffmpeg -framerate 8.651 -i l-%04d.png -vf "scale=400:-1,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse" demo.gif
   ```

The full CDP driver used for this recording is not in the repository because it hard-codes
local paths; the code above is the whole mechanism.
